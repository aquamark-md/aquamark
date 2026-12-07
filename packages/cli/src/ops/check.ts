// SPDX-License-Identifier: MIT
/**
 * `check`: validate documents and their sidecars. Every problem names a file
 * and, where there is one, a line, with a stable code and a machine-readable
 * detail. A problem never carries document text, comment bodies or names.
 */
import {
  links,
  markers,
  placement,
  recipes,
  render,
  threads,
  type FileStore,
  type SidecarRef,
  type Tree,
} from "@aquamark/core";
import { lineOf } from "./text.js";
import { walkPaths } from "./walk.js";
import { dirOf, isUnsupportedDocument, joinPath, readDocument, type Workspace } from "./workspace.js";

/**
 * Problem codes `check` reports:
 *
 * | Code | File | Meaning |
 * |---|---|---|
 * | `orphan_marker` | document | A marker with no partner (spec 4.2) |
 * | `ambiguous_sidecar` | document | More than one sidecar qualifies (spec 6.3) |
 * | `manifest_needs_repair` | document | Its sidecar was found by token, not by manifest (spec 6.3, step 2) |
 * | `malformed_manifest` | manifest | Missing, not JSON, or breaks spec 6.2 |
 * | `sidecar_without_document` | manifest | Names a document that does not exist, and no document claims it by token |
 * | `file_too_large` | thread file | Over the 2 MiB bound (spec 7.5); not read |
 * | `malformed_line` | thread file | A line a reader skips (spec 7.4); `detail` is the error class |
 * | `line_over_bound` | thread file | A value over a bound of spec 7.5 |
 * | `invalid_line` | thread file | A line a reader keeps but a Writer would refuse (spec 7.1); `detail` lists `key:problem` |
 * | `duplicate_line_id` | thread file | A line reusing an earlier line's `id` |
 * | `recipe_invalid` | document | The recipe block does not parse (spec 9.1); `detail` is the reason |
 * | `broken_link`, `ambiguous_link`, `outside_link` | document | A link that does not resolve (spec 10.2) |
 * | `unknown_section` | document | A link to a section the target does not have |
 * | `chart_policy` | document | A `vega-lite` fence breaks the chart policy (spec 11, 12.5); `detail` is the violation |
 * | `unsupported_document` | document | A marker in a file whose name ends in `.mdx`, which the format does not apply to (spec 3); one per marker |
 *
 * Host id links (`needs_host`) and unsupported link forms are not problems.
 * A relative link resolves to any file under the root, whatever its name ends
 * in; its section is checked only when the target is a Markdown document
 * (spec 10.2, 10.3).
 *
 * Warnings are reported apart from problems and never make a check fail:
 *
 * | Code | File | Meaning |
 * |---|---|---|
 * | `unguarded_marker` | document | A marker that begins a line's content, with text after it, has no guard (spec 4.6, spec 5 rule 7); `repair` adds it |
 */
export type ProblemCode =
  | "orphan_marker"
  | "ambiguous_sidecar"
  | "manifest_needs_repair"
  | "malformed_manifest"
  | "sidecar_without_document"
  | "file_too_large"
  | "malformed_line"
  | "line_over_bound"
  | "invalid_line"
  | "duplicate_line_id"
  | "recipe_invalid"
  | "broken_link"
  | "ambiguous_link"
  | "outside_link"
  | "unknown_section"
  | "chart_policy"
  | "unsupported_document";

/** Warning codes `check` reports (see above). */
export type WarningCode = "unguarded_marker";

/** One warning: the file is valid, but a tool should fix this. */
export interface CheckWarning {
  /** The file, relative to the root. */
  file: string;
  /** 1-based line. */
  line: number;
  code: WarningCode;
  /** A machine-readable class, never content; null when there is none. */
  detail: string | null;
}

/** One problem. */
export interface Problem {
  /** The file, relative to the root. */
  file: string;
  /** 1-based line, or null when the problem is about the whole file. */
  line: number | null;
  code: ProblemCode;
  /** A machine-readable class such as a reason or a violation, never content. */
  detail: string | null;
}

/** The result of `check`. */
export interface CheckResult {
  /** Documents checked. */
  documents: number;
  /** Sidecars checked. */
  sidecars: number;
  /** Problems, sorted by file, then line. */
  problems: Problem[];
  /** Warnings, sorted by file, then line. They do not make the files invalid. */
  warnings: CheckWarning[];
}

const LINK_PROBLEMS: Partial<Record<string, ProblemCode>> = {
  broken: "broken_link",
  ambiguous: "ambiguous_link",
  outside: "outside_link",
  section_unknown: "unknown_section",
};

/** The sidecars directly inside a folder's `.mica`, with their parsed manifests. */
async function sidecarsIn(store: FileStore, folder: string): Promise<{ key: string; dir: string; manifestPath: string; commentsPath: string }[]> {
  const mica = joinPath(folder, threads.SIDECAR_DIR);
  const names = (await store.list(mica)) ?? [];
  const out = [];
  for (const key of [...names].sort()) {
    const dir = joinPath(mica, key);
    if (!threads.KEY_PATTERN.test(key) || key === "." || key === ".." || !(await store.isDirectory(dir))) continue;
    out.push({ key, dir, manifestPath: `${dir}/manifest.json`, commentsPath: `${dir}/comments/comments.jsonl` });
  }
  return out;
}

async function checkThreadFile(store: FileStore, path: string, problems: Problem[]): Promise<void> {
  const size = await store.size(path);
  if (size === null) return;
  if (size > threads.LIMITS.fileBytes) {
    problems.push({ file: path, line: null, code: "file_too_large", detail: null });
    return;
  }
  const text = (await store.readText(path)) ?? "";
  const seen = new Set<string>();
  for (const p of threads.parseLines(text)) {
    const line = p.index + 1;
    if (!p.ok) {
      if (p.raw.trim() === "") continue;
      const code: ProblemCode = p.error === "too_long" ? "line_over_bound" : "malformed_line";
      problems.push({ file: path, line, code, detail: p.error });
      continue;
    }
    if (seen.has(p.line.id)) {
      problems.push({ file: path, line, code: "duplicate_line_id", detail: null });
      continue;
    }
    seen.add(p.line.id);
    const issues = threads.validateLine(p.line);
    if (issues.length > 0) {
      problems.push({ file: path, line, code: "invalid_line", detail: issues.map((i) => `${i.key}:${i.problem}`).join(",") });
    }
  }
}

async function checkDocument(
  ws: Workspace,
  doc: string,
  tree: () => Promise<Tree>,
  claimed: Set<string>,
  sidecarsToCheck: Map<string, SidecarRef>,
  problems: Problem[],
  warnings: CheckWarning[],
): Promise<void> {
  const text = await readDocument(ws, doc);
  const add = (offset: number | null, code: ProblemCode, detail: string | null = null): void => {
    problems.push({ file: doc, line: offset === null ? null : lineOf(text, offset), code, detail });
  };
  if (isUnsupportedDocument(doc)) {
    // Not a Markdown document (spec 3): every marker in it is an error, and nothing else is checked.
    for (const h of markers.markerHits(text)) add(h.start, "unsupported_document");
    return;
  }

  for (const o of markers.scan(text).orphans) add(o.start, "orphan_marker");
  for (const at of placement.unguardedMarkers(text)) warnings.push({ file: doc, line: lineOf(text, at), code: "unguarded_marker", detail: null });

  const lookup = await threads.findSidecar(ws.store, doc);
  if (lookup.status === "ambiguous_sidecar") {
    add(null, "ambiguous_sidecar", String(lookup.candidates.length));
    for (const c of lookup.candidates) claimed.add(c.dir);
  } else if (lookup.status === "found") {
    claimed.add(lookup.sidecar.dir);
    sidecarsToCheck.set(lookup.sidecar.dir, lookup.sidecar);
    if (lookup.repairManifest) add(null, "manifest_needs_repair");
  }

  const block = recipes.findRecipe(text);
  if (block) {
    const parsed = recipes.parseRecipe(block);
    if (!parsed.ok) {
      const at = lineOf(text, block.start) + (parsed.line ?? 1) - 1;
      problems.push({ file: doc, line: at, code: "recipe_invalid", detail: parsed.reason });
    }
  }

  const found = links.findLinks(text);
  if (found.length > 0) {
    const t = await tree();
    let own: string[] | null = null;
    for (const link of found) {
      const r = links.resolveLink(link, { tree: t, sourceFolder: dirOf(doc) });
      if (r.status === "same_doc") {
        const want = r.sameDoc ?? "";
        if (want === "") continue;
        own ??= links.sections(text).map((s) => s.fragment);
        if (!own.includes(want) && !own.some((f) => f.toLowerCase() === want.toLowerCase())) add(link.start, "unknown_section");
        continue;
      }
      const code = LINK_PROBLEMS[r.status];
      if (code) add(link.start, code);
    }
  }

  for (const f of render.profile(text).fences) {
    if (f.chart && !f.chart.ok) {
      const line = f.chart.line !== undefined ? f.line + f.chart.line : f.line;
      problems.push({ file: doc, line, code: "chart_policy", detail: f.chart.violation });
    }
  }
}

/**
 * Validate files and folders, relative to the root: markers, sidecars and
 * their thread files, the recipe block, links and charts. Folders are walked
 * for `.md` files (hidden folders and `node_modules` skipped), and every
 * sidecar in a visited folder's `.mica` is checked too.
 *
 * Links resolve against every file under the root, listed by name. A file
 * that is not a Markdown document is never read to resolve a link (spec
 * 10.2); only Markdown documents are read, to check sections.
 *
 * Files whose names end in `.mdx` are walked too, but the format does not
 * apply to them (spec 3): each marker found in one is a problem,
 * `unsupported_document`, and nothing else in it is checked. They count in
 * `documents`.
 *
 * The result is clean when `problems` is empty. `warnings` lists what a
 * tool should fix but does not make a file invalid: markers that need a
 * guard (spec 4.6).
 */
export async function check(ws: Workspace, options: { paths: string[] }): Promise<CheckResult> {
  const walk = await walkPaths(ws, options.paths, { unsupported: true });
  const problems: Problem[] = [];
  const warnings: CheckWarning[] = [];
  let cached: Promise<Tree> | null = null;
  const tree = (): Promise<Tree> => (cached ??= links.treeFromStore(ws.store, "", true));
  const claimed = new Set<string>();
  const sidecarsToCheck = new Map<string, SidecarRef>();

  for (const doc of walk.docs) await checkDocument(ws, doc, tree, claimed, sidecarsToCheck, problems, warnings);

  for (const folder of walk.folders) {
    for (const s of await sidecarsIn(ws.store, folder)) {
      const text = await ws.store.readText(s.manifestPath);
      const size = await ws.store.size(s.manifestPath);
      const manifest = text !== null && size !== null && size <= threads.MANIFEST_MAX_BYTES ? threads.parseManifest(text) : null;
      if (!manifest || manifest.key !== s.key) {
        const detail = text === null ? "missing" : manifest ? "key_mismatch" : null;
        problems.push({ file: s.manifestPath, line: null, code: "malformed_manifest", detail });
      } else if (!claimed.has(s.dir)) {
        const target = joinPath(folder, manifest.document);
        if ((await ws.store.size(target)) === null) {
          problems.push({ file: s.manifestPath, line: null, code: "sidecar_without_document", detail: null });
        }
      }
      sidecarsToCheck.set(s.dir, s);
    }
  }
  for (const s of sidecarsToCheck.values()) await checkThreadFile(ws.store, s.commentsPath, problems);

  const order = (a: { file: string; line: number | null }, b: { file: string; line: number | null }): number =>
    a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0);
  problems.sort(order);
  warnings.sort(order);
  return { documents: walk.docs.length, sidecars: sidecarsToCheck.size, problems, warnings };
}

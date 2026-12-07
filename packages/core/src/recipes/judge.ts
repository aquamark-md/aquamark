// SPDX-License-Identifier: MIT
/**
 * Judging a finished run (spec 9.3) from the files before and after it, as a
 * pure function. The caller reads the files; this decides.
 *
 * Decisions where the spec is silent:
 *
 * - A document is a file whose name ends in `.md`, any case. Every other file
 *   outside a sidecar is not a document: changing or creating one is
 *   `outside_scope`, whatever folder it is in.
 * - A file in a sidecar (`<folder>/.mica/<key>/...`) belongs to the document
 *   its `manifest.json` names (after the run, else before). It is in scope
 *   when that document is. A sidecar with no readable manifest belongs to no
 *   document, so a change in it is `outside_scope`. Creating sidecar files
 *   does not count toward the documents a run may create.
 * - In a sidecar, a comment file (`comments/*.jsonl`) may be created or
 *   appended to: its new text must start with its old text. Any other file
 *   there may be created, never changed. Breaking this is `sidecar_rewritten`.
 * - Deleting a file is `forbidden_action`; so is a move or rename, seen as a
 *   file gone and a file with the same content created.
 * - A changed or created document whose `mica-recipe` blocks differ from
 *   before (one added, removed or changed) is `recipe_change`.
 * - Under `changes: suggest`, a changed document is written as suggestions
 *   when, with the suggestions that are new in it rejected and the comment
 *   markers that are new in it removed, it equals its text before. A comment
 *   changes no text, so new comment markers are allowed.
 * - Created documents are counted in path order for the create limit.
 * - When several limits are broken, the class reported is the first in this
 *   order: forbidden_action, recipe_change, outside_scope,
 *   sidecar_rewritten, direct_edit_in_suggest_mode, create_limit.
 */
import { remove, reject, scan, shape } from "../markers/index.js";
import type { RunPolicy } from "../types.js";
import { topLevelFences } from "./fences.js";
import { checkRunAction, pathSegments } from "./run.js";

/** One file as the judge sees it. */
export interface JudgedFile {
  /** Any fingerprint of the file's exact bytes, equal for equal bytes. */
  hash: string;
  /** The file's text, needed for documents, comment files and manifests. */
  text?: string;
}

/** A change seen in a file the caller watched by its metadata only. */
export interface OutsideChange {
  path: string;
  change: "created" | "changed" | "deleted";
}

/** What `judgeRun` takes. Paths are relative to the tree root, with `/`. */
export interface JudgeInput {
  policy: RunPolicy;
  /** The document that holds the recipe. */
  document: string;
  /** The files the caller copied before the run, by path. */
  before: ReadonlyMap<string, JudgedFile>;
  /** The same set of paths read again after the run, plus any new file under them. */
  after: ReadonlyMap<string, JudgedFile>;
  /** Changes to files the caller did not copy, seen by their metadata. */
  outside?: readonly OutsideChange[];
}

/** The class of a broken limit. */
export type Violation =
  | "forbidden_action"
  | "recipe_change"
  | "outside_scope"
  | "sidecar_rewritten"
  | "direct_edit_in_suggest_mode"
  | "create_limit";

/** The order in which violations are reported when several apply. */
export const VIOLATION_ORDER: readonly Violation[] = [
  "forbidden_action",
  "recipe_change",
  "outside_scope",
  "sidecar_rewritten",
  "direct_edit_in_suggest_mode",
  "create_limit",
];

/** The verdict on a run. */
export type Verdict =
  | {
      ok: true;
      outcome: "done" | "nothing_to_change";
      /** Files changed, created and deleted, in path order. */
      changed: string[];
      created: string[];
    }
  | {
      ok: false;
      violation: Violation;
      /** The path that broke the reported limit. */
      path: string;
      /** How many limits were broken, over all files. */
      count: number;
      changed: string[];
      created: string[];
      deleted: string[];
    };

/** True for a document name: ends in `.md`, any case. */
export function isDocumentPath(path: string): boolean {
  return /\.md$/i.test(path);
}

/** The sidecar a path lies in: its folder, key and the rest of the path, or null. */
export function sidecarOf(path: string): { folder: string; key: string; rest: string } | null {
  const segs = pathSegments(path) ?? [];
  const i = segs.indexOf(".mica");
  if (i < 0 || i + 2 >= segs.length) return null;
  return { folder: segs.slice(0, i).join("/"), key: segs[i + 1]!, rest: segs.slice(i + 2).join("/") };
}

function manifestDocument(file: JudgedFile | undefined): string | null {
  if (!file?.text) return null;
  try {
    const v: unknown = JSON.parse(file.text);
    const d = typeof v === "object" && v !== null ? (v as Record<string, unknown>).document : undefined;
    return typeof d === "string" && d !== "" && !d.includes("/") && !d.includes("\\") ? d : null;
  } catch {
    return null;
  }
}

/** The text of every top-level `mica-recipe` block, in order. */
function recipeTexts(text: string | undefined): string[] {
  const doc = text ?? "";
  return topLevelFences(doc)
    .filter((f) => f.info === "mica-recipe")
    .map((f) => doc.slice(f.start, f.textEnd));
}

const sameList = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * A document's text with the markers a run added taken out: each new
 * suggestion rejected, each new comment's markers removed.
 */
export function withoutNewMarkers(before: string, after: string): string {
  const old = new Set(scan(before).tokens);
  let text = after;
  for (const token of scan(after).tokens) {
    if (old.has(token)) continue;
    const next = shape(text, token) ? reject(text, token) : remove(text, token);
    if (next !== null) text = next;
  }
  return text;
}

/** Judge a run from the files before and after it (spec 9.3). */
export function judgeRun(input: JudgeInput): Verdict {
  const { policy, document, before, after } = input;
  const found: { violation: Violation; path: string }[] = [];
  const add = (violation: Violation, path: string): void => void found.push({ violation, path });

  const deleted = [...before.keys()].filter((p) => !after.has(p)).sort();
  const created = [...after.keys()].filter((p) => !before.has(p)).sort();
  const changed = [...after.keys()].filter((p) => before.has(p) && before.get(p)!.hash !== after.get(p)!.hash).sort();

  for (const p of deleted) add("forbidden_action", p);

  const inScope = (path: string): boolean => checkRunAction(policy, document, { type: "edit", path, asSuggestion: true }, 0).allowed;

  const sidecarOwner = (sc: { folder: string; key: string }): string | null => {
    const manifest = [sc.folder, ".mica", sc.key, "manifest.json"].filter((s) => s !== "").join("/");
    const name = manifestDocument(after.get(manifest)) ?? manifestDocument(before.get(manifest));
    return name === null ? null : [sc.folder, name].filter((s) => s !== "").join("/");
  };

  let createdDocs = 0;
  for (const p of [...changed, ...created]) {
    const isNew = !before.has(p);
    const sc = sidecarOf(p);
    if (sc) {
      const owner = sidecarOwner(sc);
      if (owner === null || !inScope(owner)) {
        add("outside_scope", p);
        continue;
      }
      if (!isNew) {
        const isComments = /^comments\/[^/]+\.jsonl$/.test(sc.rest);
        const old = before.get(p)!.text;
        const now = after.get(p)!.text;
        if (!isComments || old === undefined || now === undefined || !now.startsWith(old)) add("sidecar_rewritten", p);
      }
      continue;
    }
    if (!isDocumentPath(p)) {
      add("outside_scope", p);
      continue;
    }
    const was = before.get(p)?.text;
    const now = after.get(p)?.text;
    if (!sameList(recipeTexts(was), recipeTexts(now))) add("recipe_change", p);
    let decision;
    if (isNew) {
      decision = checkRunAction(policy, document, { type: "create", path: p }, createdDocs);
      createdDocs++;
    } else {
      const asSuggestion = policy.changes === "suggest" && was !== undefined && now !== undefined && withoutNewMarkers(was, now) === was;
      decision = checkRunAction(policy, document, { type: "edit", path: p, asSuggestion }, 0);
    }
    if (!decision.allowed) add(decision.reason as Violation, p);
  }

  for (const o of input.outside ?? []) {
    if (o.change === "deleted") add("forbidden_action", o.path);
    else add("outside_scope", o.path);
  }

  if (found.length === 0) {
    const outcome = changed.length + created.length === 0 ? "nothing_to_change" : "done";
    return { ok: true, outcome, changed, created };
  }
  const rank = (v: Violation): number => VIOLATION_ORDER.indexOf(v);
  const first = [...found].sort((a, b) => rank(a.violation) - rank(b.violation) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))[0]!;
  return { ok: false, violation: first.violation, path: first.path, count: found.length, changed, created, deleted };
}

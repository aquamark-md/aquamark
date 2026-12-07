// SPDX-License-Identifier: MIT
/**
 * Links (spec 10): finding links in a document, resolving them inside a tree,
 * and the fragments of headings and code blocks.
 */
import {
  AquaMarkError,
  type FileStore,
  type HostResolver,
  type LinkRef,
  type LinkResolution,
  type Section,
  type Tree,
  type TreeDoc,
  type TreeFile,
} from "../types.js";
import { normalizeLabel, scanBlocks } from "./blocks.js";
import { closingBracket, codeSpanAt, destinationAt, isEscapable, paragraphEnd, renderInlineText, unescape } from "./inline.js";

/** The host id link scheme and prefix. */
export const HOST_LINK_PREFIX = "mica://doc/";

/** The name of the sidecar folders a tree leaves out (spec 6). */
const SIDECAR_FOLDER = ".mica";

/**
 * True for the name of a Markdown document (spec 10.2): it ends in `.md`, in
 * any letter case. A name ending in `.mdx` is not one (spec 3).
 */
function isMarkdownName(name: string): boolean {
  return /\.md$/i.test(name);
}

// ---------------------------------------------------------------------------
// Finding links
// ---------------------------------------------------------------------------

function percentDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** Drop leading `./` segments from a path. */
function stripDotSlash(path: string): string {
  let p = path;
  while (p.startsWith("./")) p = p.slice(2);
  return p;
}

interface DestParts {
  /** The path before any `#` or `?`, undecoded. */
  path: string;
  /** What follows `#`, or null. */
  fragment: string | null;
}

/** Split a destination (angle brackets removed, escapes resolved) into path and fragment. */
function splitDestination(inner: string): DestParts {
  const hash = inner.indexOf("#");
  const beforeHash = hash === -1 ? inner : inner.slice(0, hash);
  const fragment = hash === -1 ? null : inner.slice(hash + 1);
  const query = beforeHash.indexOf("?");
  return { path: query === -1 ? beforeHash : beforeHash.slice(0, query), fragment };
}

/** The destination without angle brackets and with escapes resolved. */
function destinationInner(raw: string): string {
  const inner = raw.startsWith("<") && raw.endsWith(">") ? raw.slice(1, -1) : raw;
  return unescape(inner);
}

/**
 * The path a path link names, as written: angle brackets, fragment, query
 * and leading `./` removed, but not percent-decoded.
 */
export function writtenPath(key: string): string {
  return stripDotSlash(splitDestination(destinationInner(key)).path);
}

const UNSUPPORTED_BASE = { key: null, target: null, fragment: null, kind: "unsupported" } as const;

/** Classify an inline link or autolink destination. */
function classify(raw: string, dest: string, start: number, end: number, autolink: boolean): LinkRef {
  const base = { raw, start, end };
  const inner = autolink ? dest : destinationInner(dest);
  if (inner === "" || inner.startsWith("#")) {
    return { ...base, kind: "same_doc", key: null, target: null, fragment: inner === "" ? null : inner.slice(1) };
  }
  if (/^https?:/i.test(inner)) {
    return { ...base, kind: "external", key: null, target: null, fragment: null };
  }
  if (inner.startsWith(HOST_LINK_PREFIX)) {
    const rest = inner.slice(HOST_LINK_PREFIX.length);
    const hash = rest.indexOf("#");
    const id = hash === -1 ? rest : rest.slice(0, hash);
    return {
      ...base,
      kind: "id",
      key: dest,
      target: percentDecode(id),
      fragment: hash === -1 ? null : rest.slice(hash + 1),
    };
  }
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(inner) || inner.startsWith("//") || autolink) {
    return { ...base, ...UNSUPPORTED_BASE, unsupported: "scheme" };
  }
  const parts = splitDestination(inner);
  return {
    ...base,
    kind: "path",
    key: dest,
    target: percentDecode(stripDotSlash(parts.path)),
    fragment: parts.fragment,
  };
}

/** A wiki link's parts: `[[target#heading|alias]]`. */
function wikiLink(raw: string, content: string, start: number, end: number): LinkRef {
  // In a table the pipe is written `\|`; either spelling starts the alias.
  const pipe = content.indexOf("|");
  let targetPart = pipe === -1 ? content : content.slice(0, pipe);
  if (pipe !== -1 && targetPart.endsWith("\\")) targetPart = targetPart.slice(0, -1);
  const hash = targetPart.indexOf("#");
  const name = (hash === -1 ? targetPart : targetPart.slice(0, hash)).trim();
  const fragment = hash === -1 ? null : targetPart.slice(hash + 1).trim();
  if (name === "") {
    return { raw, start, end, kind: "same_doc", key: null, target: null, fragment };
  }
  return { raw, start, end, kind: "wiki", key: `[[${targetPart}]]`, target: name, fragment };
}

/** Trim the punctuation an extended autolink leaves out at its end. */
function trimBareUrl(url: string): string {
  let u = url;
  for (;;) {
    const last = u[u.length - 1];
    if (last !== undefined && `?!.,:*_~'"`.includes(last)) {
      u = u.slice(0, -1);
      continue;
    }
    if (last === ")") {
      const opens = u.split("(").length - 1;
      const closes = u.split(")").length - 1;
      if (closes > opens) {
        u = u.slice(0, -1);
        continue;
      }
    }
    return u;
  }
}

/** The document with code and link reference definition lines blanked out, offsets kept. */
function maskedText(markdown: string, masked: boolean[]): string {
  let line = 0;
  let out = "";
  let start = 0;
  for (;;) {
    const nl = markdown.indexOf("\n", start);
    const end = nl === -1 ? markdown.length : nl + 1;
    const piece = markdown.slice(start, end);
    out += masked[line] ? piece.replace(/[^\r\n]/g, " ") : piece;
    if (nl === -1) break;
    start = end;
    line++;
  }
  return out;
}

/**
 * Every link in a document, in order: relative links (angle-bracket
 * destinations included), wiki links (`[[Name]]`, `[[Name#Heading]]`,
 * `[[Name|alias]]`), same-document links, external `http` and `https` links,
 * host id links, and the unsupported forms of spec 10.2 (HTML anchors,
 * reference-style links, other schemes). Links inside code are not links,
 * and HTML comments (markers included) hold no links. Images are not links.
 */
export function findLinks(markdown: string): LinkRef[] {
  const scan = scanBlocks(markdown);
  const text = maskedText(markdown, scan.masked);
  const links: LinkRef[] = [];
  const unsupported = (start: number, end: number, reason: "html_anchor" | "reference_link" | "scheme"): void => {
    links.push({ raw: markdown.slice(start, end), start, end, ...UNSUPPORTED_BASE, unsupported: reason });
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "\\" && isEscapable(text[i + 1])) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const span = codeSpanAt(text, i, paragraphEnd(text, i));
      if (span) i = span.end;
      else while (text[i] === "`") i++;
      continue;
    }
    if (ch === "<") {
      if (text.startsWith("<!--", i)) {
        const close = text.indexOf("-->", i + 4);
        i = close === -1 ? text.length : close + 3;
        continue;
      }
      const rest = text.slice(i, i + 4096);
      const auto = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/.exec(rest);
      if (auto) {
        const end = i + auto[0].length;
        links.push(classify(markdown.slice(i, end), auto[1]!, i, end, true));
        i = end;
        continue;
      }
      const email = /^<[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*>/.exec(rest);
      if (email) {
        unsupported(i, i + email[0].length, "scheme");
        i += email[0].length;
        continue;
      }
      const anchor = /^<a(?=[\s>/])[^<>]*>/i.exec(rest);
      if (anchor) {
        unsupported(i, i + anchor[0].length, "html_anchor");
        i += anchor[0].length;
        continue;
      }
      const tag = /^<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/.exec(rest);
      i += tag ? tag[0].length : 1;
      continue;
    }
    if (ch === "[" && text[i + 1] === "[") {
      const wiki = /^\[\[([^[\]\n]+)\]\]/.exec(text.slice(i, i + 4096));
      if (wiki) {
        const end = i + wiki[0].length;
        links.push(wikiLink(markdown.slice(i, end), markdown.slice(i + 2, end - 2), i, end));
        i = end;
        continue;
      }
    }
    if (ch === "!" && text[i + 1] === "[") {
      const limit = paragraphEnd(text, i);
      const close = closingBracket(text, i + 1, limit);
      const dest = close === -1 ? null : destinationAt(text, close + 1, limit);
      // An image is not a link: skip it whole.
      i = dest ? dest.end : i + 1;
      continue;
    }
    if (ch === "[") {
      const limit = paragraphEnd(text, i);
      const close = closingBracket(text, i, limit);
      if (close !== -1) {
        const dest = destinationAt(text, close + 1, limit);
        if (dest) {
          const destStart = text.indexOf(dest.raw, close + 2);
          const rawDest = markdown.slice(destStart, destStart + dest.raw.length);
          links.push(classify(markdown.slice(i, dest.end), rawDest, i, dest.end, false));
          i = dest.end;
          continue;
        }
        const isFootnote = text[i + 1] === "^";
        const label = text[close + 1] === "[" ? /^\[((?:[^[\]\\]|\\.)*)\]/.exec(text.slice(close + 1, limit)) : null;
        if (label && !isFootnote) {
          const end = close + 1 + label[0].length;
          unsupported(i, end, "reference_link");
          i = end;
          continue;
        }
        if (!isFootnote && scan.definitions.has(normalizeLabel(text.slice(i + 1, close)))) {
          unsupported(i, close + 1, "reference_link");
          i = close + 1;
          continue;
        }
      }
      i++;
      continue;
    }
    if ((ch === "h" || ch === "H" || ch === "m") && (i === 0 || /[\s*_~(]/.test(text[i - 1]!))) {
      const rest = text.slice(i, i + 4096);
      const bare = /^https?:\/\/[^\s<]+/i.exec(rest) ?? (rest.startsWith(HOST_LINK_PREFIX) ? /^mica:\/\/doc\/[^\s<>()[\]"'`]+/.exec(rest) : null);
      if (bare) {
        const url = trimBareUrl(bare[0]);
        const minimum = url.startsWith(HOST_LINK_PREFIX) ? HOST_LINK_PREFIX.length : "http://".length;
        if (url.length > minimum) {
          const end = i + url.length;
          links.push(classify(markdown.slice(i, end), url, i, end, true));
          i = end;
          continue;
        }
      }
    }
    i++;
  }
  return links;
}

// ---------------------------------------------------------------------------
// Fragments
// ---------------------------------------------------------------------------

/**
 * A heading's fragment (spec 10.3): the GitHub-style slug of its rendered
 * text. Code spans count verbatim; emphasis markers, link syntax and other
 * punctuation are dropped; spaces become `-`; letters are lower-cased.
 *
 * Rendered text means what a reader shows: `_` is dropped only where it is
 * emphasis, HTML comments and tags (markers included) are dropped, and a link
 * or image counts as its text. Every character that is not a letter, a mark,
 * a digit, `_`, `-` or a space is then removed, and each space becomes `-`.
 */
export function slugify(headingText: string): string {
  return renderInlineText(headingText)
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

/**
 * Every linkable place in a document, in order: headings with `-1`, `-2`
 * appended to repeats, and fenced code blocks (spec 10.3).
 *
 * A fenced code block's fragment is `code-N`, where N counts the code blocks
 * since the nearest heading above it (from 1), joined to that heading's
 * fragment with `/`: `install/code-2`. Code blocks above the first heading
 * are plain `code-1`, `code-2`.
 */
export function sections(markdown: string): Section[] {
  const scan = scanBlocks(markdown);
  const occurrences = new Map<string, number>();
  const result: Section[] = [];
  let heading: string | null = null;
  let code = 0;
  for (const item of scan.items) {
    if (item.type === "heading") {
      const base = slugify(item.text);
      let fragment = base;
      while (occurrences.has(fragment)) {
        const n = (occurrences.get(base) ?? 0) + 1;
        occurrences.set(base, n);
        fragment = `${base}-${n}`;
      }
      occurrences.set(fragment, 0);
      heading = fragment;
      code = 0;
      result.push({ kind: "heading", line: item.line + 1, fragment });
    } else {
      code++;
      const prefix = heading === null ? "" : `${heading}/`;
      result.push({ kind: "code", line: item.line + 1, fragment: `${prefix}code-${code}` });
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Resolving links
// ---------------------------------------------------------------------------

/** The context a link is resolved in. */
export interface ResolveContext {
  tree: Tree;
  /** The id of the folder that holds the linking document. */
  sourceFolder: string;
  /** Resolves host id links. Without one, they are `needs_host` (spec 10.1). */
  host?: HostResolver;
}

/** A host resolver that looks ids up among a tree's documents, for tests and single-tree tools. */
export function treeHost(tree: Tree): HostResolver {
  const byId = new Map(tree.docs.map((d) => [d.id, d]));
  return { resolveId: (id) => byId.get(id) ?? null };
}

type Choice<T> = { status: "one"; item: T } | { status: "none" } | { status: "ambiguous" };

/** Exact matches first; only when there are none, case-insensitive ones. Several are ambiguous. */
function chooseByName<T>(items: T[], exact: (item: T) => boolean, loose: (item: T) => boolean): Choice<T> {
  for (const test of [exact, loose]) {
    const found = items.filter(test);
    if (found.length === 1) return { status: "one", item: found[0]! };
    if (found.length > 1) return { status: "ambiguous" };
  }
  return { status: "none" };
}

/** Resolve a fragment against a document's sections, when its content is known. */
function withFragment(doc: TreeDoc, fragment: string | null, wiki: boolean): LinkResolution {
  if (fragment === null || fragment === "") return { status: "resolved", docId: doc.id, fragment: null };
  const written = wiki ? fragment : percentDecode(fragment);
  const wanted = wiki ? [slugify(fragment), written] : [written];
  if (doc.content === undefined) return { status: "resolved", docId: doc.id, fragment: wanted[0]! };
  const known = sections(doc.content).map((s) => s.fragment);
  for (const want of wanted) {
    if (known.includes(want)) return { status: "resolved", docId: doc.id, fragment: want };
  }
  for (const want of wanted) {
    const loose = known.find((k) => k.toLowerCase() === want.toLowerCase());
    if (loose !== undefined) return { status: "resolved", docId: doc.id, fragment: loose };
  }
  return { status: "section_unknown", docId: doc.id, fragment: null };
}

function resolvePath(link: LinkRef, context: ResolveContext): LinkResolution {
  const { tree } = context;
  const parts =
    link.key !== null ? splitDestination(destinationInner(link.key)) : { path: link.target ?? "", fragment: link.fragment };
  const raw = parts.path;
  const folders = new Map(tree.folders.map((f) => [f.id, f]));
  const isFolder = (id: string): boolean => id === tree.root || folders.has(id);

  let folder = raw.startsWith("/") ? tree.root : context.sourceFolder;
  if (!isFolder(folder)) return { status: "broken" };

  // Normalize lexically, as a URL is: `..` cancels the segment before it.
  const segments = raw.split("/").map(percentDecode);
  const last = segments.pop() ?? "";
  const down: string[] = [];
  let up = 0;
  for (const seg of [...segments, ...(last === ".." ? [last] : [])]) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (down.length > 0) down.pop();
      else up++;
    } else {
      down.push(seg);
    }
  }

  for (let k = 0; k < up; k++) {
    if (folder === tree.root) return { status: "outside" };
    const parent = folders.get(folder)?.parent;
    if (parent === undefined || !isFolder(parent)) return { status: "broken" };
    folder = parent;
  }
  for (const seg of down) {
    const children = tree.folders.filter((f) => f.parent === folder);
    const choice = chooseByName(
      children,
      (f) => f.name === seg,
      (f) => f.name.toLowerCase() === seg.toLowerCase(),
    );
    if (choice.status !== "one") return { status: choice.status === "none" ? "broken" : "ambiguous" };
    folder = choice.item.id;
  }

  // A path names a file, whatever its name ends in (spec 10.2); a folder is broken.
  const entries: (TreeDoc | TreeFile)[] = [...tree.docs, ...(tree.files ?? [])].filter((d) => d.folder === folder);
  const choice = chooseByName(
    entries,
    (d) => d.name === last,
    (d) => d.name.toLowerCase() === last.toLowerCase(),
  );
  if (choice.status !== "one") return { status: choice.status === "none" ? "broken" : "ambiguous" };
  const target = choice.item;
  if (isMarkdownName(target.name)) return withFragment(target, parts.fragment, false);
  // Not a Markdown document: its fragment is not checked (spec 10.3).
  const fragment = parts.fragment === null || parts.fragment === "" ? null : percentDecode(parts.fragment);
  return { status: "resolved", docId: target.id, fragment };
}

/** The names of the folders that hold a document, from the root down. */
function folderNames(tree: Tree, folderId: string): string[] {
  const folders = new Map(tree.folders.map((f) => [f.id, f]));
  const names: string[] = [];
  const seen = new Set<string>();
  let id = folderId;
  while (id !== tree.root && !seen.has(id)) {
    seen.add(id);
    const folder = folders.get(id);
    if (!folder) break;
    names.unshift(folder.name);
    id = folder.parent;
  }
  return names;
}

function resolveWiki(link: LinkRef, context: ResolveContext): LinkResolution {
  const { tree } = context;
  const segments = (link.target ?? "").split("/").filter((s) => s !== "");
  const name = segments.pop() ?? "";
  if (name === "") return { status: "broken" };
  const matches = (doc: TreeDoc, eq: (a: string, b: string) => boolean): boolean => {
    if (!(eq(doc.name, name) || eq(doc.name, `${name}.md`))) return false;
    if (segments.length === 0) return true;
    const path = folderNames(tree, doc.folder);
    if (path.length < segments.length) return false;
    const tail = path.slice(path.length - segments.length);
    return tail.every((p, k) => eq(p, segments[k]!));
  };
  const choice = chooseByName(
    tree.docs,
    (d) => matches(d, (a, b) => a === b),
    (d) => matches(d, (a, b) => a.toLowerCase() === b.toLowerCase()),
  );
  if (choice.status !== "one") return { status: choice.status === "none" ? "broken" : "ambiguous" };
  return withFragment(choice.item, link.fragment, true);
}

/**
 * Resolve one link (spec 10.2): resolved, section unknown, broken, ambiguous,
 * outside, unsupported, or `needs_host` for a host id link with no host.
 * External and same-document links are reported as such, not checked.
 *
 * Paths are relative to the linking document's folder and percent-decoded.
 * A path names a file, whatever its name ends in: a document in `tree.docs`
 * or a file in `tree.files`, and the extension is part of the name. An exact
 * name match beats a case-insensitive one; several matches are ambiguous.
 * Wiki names match document names in `tree.docs` anywhere in the tree,
 * case-insensitively, with `.md` optional, and never a file in `tree.files`.
 *
 * When the target is a Markdown document whose content is known, its
 * fragment is checked against the target's sections; a fragment that names
 * none is `section_unknown`. On any other file the fragment is not checked
 * (spec 10.3): it is returned percent-decoded.
 */
export function resolveLink(link: LinkRef, context: ResolveContext): LinkResolution {
  switch (link.kind) {
    case "external":
      return { status: "external" };
    case "unsupported":
      return { status: "unsupported", unsupported: link.unsupported ?? "scheme" };
    case "same_doc": {
      const fragment = link.fragment ?? "";
      const wiki = link.raw.startsWith("[[");
      return { status: "same_doc", sameDoc: wiki ? slugify(fragment) : percentDecode(fragment) };
    }
    case "id": {
      if (!context.host) return { status: "needs_host" };
      const doc = link.target ? context.host.resolveId(link.target) : null;
      if (!doc) return { status: "broken" };
      return withFragment(doc, link.fragment, false);
    }
    case "path":
      return resolvePath(link, context);
    case "wiki":
      return resolveWiki(link, context);
  }
}

// ---------------------------------------------------------------------------
// Trees
// ---------------------------------------------------------------------------

/**
 * Build a `Tree` from a store: every folder, `.md` document and other file
 * under `root`, with ids equal to their paths. Sidecar folders are skipped.
 * Files that are not Markdown documents go in `files`, by name only: they are
 * never read (spec 10.2). Document content is read only when `withContent`
 * is true, and only for Markdown documents.
 *
 * The tree's root id is `root` itself (the empty string for the store's
 * root). Entries are taken in name order. Throws `not_a_folder` when `root`
 * is not a folder.
 */
export async function treeFromStore(store: FileStore, root?: string, withContent?: boolean): Promise<Tree> {
  const rootId = (root ?? "").replace(/^\/+|\/+$/g, "");
  const files: TreeFile[] = [];
  const tree: Tree = { root: rootId, folders: [], docs: [], files };
  const top = await store.list(rootId);
  if (top === null) throw new AquaMarkError("not_a_folder", "The tree root is not a folder");

  const walk = async (dir: string, names: string[]): Promise<void> => {
    for (const name of [...names].sort()) {
      if (name === SIDECAR_FOLDER) continue;
      const path = dir === "" ? name : `${dir}/${name}`;
      if (await store.isDirectory(path)) {
        tree.folders.push({ id: path, name, parent: dir });
        const inner = await store.list(path);
        if (inner) await walk(path, inner);
      } else if (isMarkdownName(name)) {
        const doc: TreeDoc = { id: path, name, folder: dir };
        if (withContent) {
          const content = await store.readText(path);
          if (content !== null) doc.content = content;
        }
        tree.docs.push(doc);
      } else {
        files.push({ id: path, name, folder: dir });
      }
    }
  };
  await walk(rootId, top);
  return tree;
}

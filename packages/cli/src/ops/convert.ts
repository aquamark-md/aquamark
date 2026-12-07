// SPDX-License-Identifier: MIT
/**
 * Conversion to and from CriticMarkup, the brace-delimited review syntax:
 * `{++insert++}`, `{--delete--}`, `{~~old~>new~~}`, `{>>comment<<}` and
 * `{==highlight==}`.
 *
 * To CriticMarkup: each anchored suggestion becomes its CriticMarkup form, each
 * comment anchor a highlight, and the thread's comments follow it as comment
 * blocks, one per comment. From it: each construct becomes markers placed
 * under spec 5 and a new thread, its following comment blocks becoming the
 * thread's comments. What each direction loses is listed in the package's
 * README.
 */
import { AquaMarkError, markers, placement, threads, type Actor, type FoldResult, type MarkerSegment, type ThreadShape } from "@aquamark/core";
import { clip, headingAt, lineOf } from "./text.js";
import {
  appendLines,
  lookupSidecar,
  mintThreadToken,
  readDocument,
  refuseUnsupportedDocument,
  rollbackDocument,
  toActor,
  treePath,
  writeDocument,
  type ActorInput,
  type LineFields,
  type Workspace,
} from "./workspace.js";

/**
 * The names a caller may give for the conversion: `criticmarkup`, the
 * documented one, and `critic`, its short form.
 */
export const CRITICMARKUP_NAMES = ["criticmarkup", "critic"] as const;

/** Every delimiter of CriticMarkup. Text that holds one may be misread by another tool. */
const DELIMITERS = /\{\+\+|\+\+\}|\{--|--\}|\{~~|~>|~~\}|\{==|==\}|\{>>|<<\}/g;

/** What `toCritic` could not carry over. */
export interface CriticLosses {
  /** Threads with no markers in the document: CriticMarkup has nowhere to put them. */
  detachedThreads: number;
  /** Orphan markers, dropped. */
  orphanMarkers: number;
  /** Comment anchors whose highlight was dropped because it enclosed or overlapped another construct; their comments stay, as comment blocks where the anchor began. */
  highlights: number;
  /** Marker pairs in none of the shapes of spec 4.3, or overlapping another suggestion: markers dropped, text kept. */
  unsupported: number;
  /** Delimiters of CriticMarkup already present in the text or a comment, copied as they are. */
  delimiterConflicts: number;
}

/** The result of `toCritic`. */
export interface ToCriticText {
  text: string;
  /** Threads written as CriticMarkup constructs. */
  threads: number;
  lost: CriticLosses;
}

interface Construct {
  token: string;
  kind: "comment" | "insert" | "delete" | "replace" | "other";
  start: number;
  end: number;
  segs: MarkerSegment[];
}

/**
 * Convert a document with AquaMark markers to CriticMarkup. `folded` is
 * its sidecar's threads (comments come from there). Pure.
 */
export function toCritic(doc: string, folded: FoldResult): ToCriticText {
  const hits = markers.markerHits(doc);
  const scanned = markers.scan(doc);
  const lost: CriticLosses = { detachedThreads: 0, orphanMarkers: scanned.orphans.length, highlights: 0, unsupported: 0, delimiterConflicts: 0 };
  const byToken = new Map(folded.threads.map((t) => [t.token, t]));
  lost.detachedThreads = folded.threads.filter((t) => !scanned.tokens.includes(t.token)).length;

  const copy = (a: number, b: number): string => {
    let out = "";
    let at = a;
    for (const h of hits) {
      if (h.end <= at || h.start >= b) continue;
      out += doc.slice(at, Math.max(at, h.start));
      at = Math.max(at, h.end);
    }
    return out + doc.slice(at, Math.max(at, b));
  };
  const conflicts = (s: string): number => [...s.matchAll(DELIMITERS)].length;
  const comments = (token: string): string => {
    let out = "";
    for (const c of byToken.get(token)?.comments ?? []) {
      lost.delimiterConflicts += conflicts(c.body);
      out += `{>>${c.body}<<}`;
    }
    return out;
  };

  const constructs: Construct[] = [];
  for (const token of scanned.tokens) {
    const segs = scanned.segments.filter((s) => s.token === token);
    const start = Math.min(...segs.map((s) => s.start));
    const end = Math.max(...segs.map((s) => s.end));
    let kind: Construct["kind"] = "other";
    if (segs.length === 1 && segs[0]!.kind === "c") kind = "comment";
    else kind = markers.shape(doc, token)?.kind ?? "other";
    constructs.push({ token, kind, start, end, segs });
  }
  constructs.sort((a, b) => a.start - b.start || b.end - a.end);

  // Decide which constructs are written whole, and which comments become
  // comment blocks at a later position (their highlight lost).
  const points: { pos: number; token: string }[] = [];
  const top: Construct[] = [];
  const demote = (c: Construct, pos: number): void => {
    lost.highlights++;
    points.push({ pos, token: c.token });
  };
  for (const c of constructs) {
    if (c.kind === "other") {
      lost.unsupported++;
      continue;
    }
    if (c.kind === "comment" && constructs.some((o) => o !== c && o.kind !== "other" && o.start >= c.start && o.end <= c.end)) {
      demote(c, c.start);
      continue;
    }
    const clash = top.find((t) => c.start < t.end && t.start < c.end);
    if (!clash) {
      top.push(c);
    } else if (c.kind === "comment") {
      demote(c, Math.min(c.start, clash.start));
    } else if (clash.kind === "comment") {
      top.splice(top.indexOf(clash), 1);
      demote(clash, Math.min(clash.start, c.start));
      top.push(c);
    } else {
      lost.unsupported++;
    }
  }
  for (const p of points) {
    const inside = top.find((t) => t.start < p.pos && p.pos < t.end);
    if (inside) p.pos = inside.start;
  }
  top.sort((a, b) => a.start - b.start);
  points.sort((a, b) => a.pos - b.pos);

  let out = "";
  let at = 0;
  let pi = 0;
  const flushPoints = (upTo: number): void => {
    while (pi < points.length && points[pi]!.pos <= upTo) {
      const p = points[pi++]!;
      const plain = copy(at, Math.max(at, p.pos));
      lost.delimiterConflicts += conflicts(plain);
      out += plain + comments(p.token);
      at = Math.max(at, p.pos);
    }
  };
  for (const c of top) {
    flushPoints(c.start);
    const plain = copy(at, c.start);
    lost.delimiterConflicts += conflicts(plain);
    out += plain;
    const inner = (s: MarkerSegment | undefined): string => {
      const t = s ? copy(s.innerStart, s.innerEnd) : "";
      lost.delimiterConflicts += conflicts(t);
      return t;
    };
    const del = c.segs.find((s) => s.kind === "s-");
    const ins = c.segs.find((s) => s.kind === "s+");
    if (c.kind === "comment") {
      const text = inner(c.segs[0]);
      out += (text === "" ? "" : `{==${text}==}`) + comments(c.token);
    } else if (c.kind === "insert") {
      out += `{++${inner(ins)}++}` + comments(c.token);
    } else if (c.kind === "delete") {
      out += `{--${inner(del)}--}` + comments(c.token);
    } else {
      out += `{~~${inner(del)}~>${inner(ins)}~~}` + comments(c.token);
    }
    at = c.end;
  }
  flushPoints(doc.length);
  const rest = copy(at, doc.length);
  lost.delimiterConflicts += conflicts(rest);
  out += rest;
  return { text: out, threads: top.length + points.length, lost };
}

// ---------------------------------------------------------------------------
// From CriticMarkup
// ---------------------------------------------------------------------------

/** One CriticMarkup construct found in a text. */
export interface CriticConstruct {
  kind: "insert" | "delete" | "replace" | "highlight" | "comment";
  /** Offset of the opening `{`. */
  start: number;
  /** Offset just past the closing `}`. */
  end: number;
  /** The inserted, deleted, old or highlighted text, or the comment. */
  text: string;
  /** For `replace`, the new text. */
  with?: string;
}

const OPEN = /\{(\+\+|--|~~|==|>>)/g;
const CLOSE: Record<string, string> = { "++": "++}", "--": "--}", "~~": "~~}", "==": "==}", ">>": "<<}" };
const KIND: Record<string, CriticConstruct["kind"]> = {
  "++": "insert",
  "--": "delete",
  "~~": "replace",
  "==": "highlight",
  ">>": "comment",
};

/** Ranges of fenced code blocks and inline code spans, where CriticMarkup is plain text. */
function codeRanges(text: string): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  const lines = text.split("\n");
  let offset = 0;
  let fence: { char: string; len: number; start: number } | null = null;
  const outside: { start: number; end: number }[] = [];
  let runStart = 0;
  for (const raw of lines) {
    const lineEnd = offset + raw.length;
    const line = raw.replace(/\r$/, "");
    if (fence) {
      const m = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
      if (m && m[1]![0] === fence.char && m[1]!.length >= fence.len) {
        out.push({ start: fence.start, end: lineEnd });
        fence = null;
        runStart = lineEnd;
      }
    } else {
      const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (m && !(m[1]![0] === "`" && m[2]!.includes("`"))) {
        outside.push({ start: runStart, end: offset });
        fence = { char: m[1]![0]!, len: m[1]!.length, start: offset };
      }
    }
    offset = lineEnd + 1;
  }
  if (fence) out.push({ start: fence.start, end: text.length });
  else outside.push({ start: runStart, end: text.length });
  for (const r of outside) {
    const part = text.slice(r.start, r.end);
    const runs = [...part.matchAll(/`+/g)];
    for (let i = 0; i < runs.length; i++) {
      const open = runs[i]!;
      const j = runs.findIndex((x, k) => k > i && x[0].length === open[0].length);
      if (j < 0) continue;
      out.push({ start: r.start + open.index, end: r.start + runs[j]!.index + runs[j]![0].length });
      i = j;
    }
  }
  return out;
}

/**
 * Find the CriticMarkup constructs in a text, outside code. An opener
 * with no closer is plain text and is counted in `unclosed`. Throws
 * `critic_nesting` for a construct that holds another opener, and
 * `critic_malformed` for a substitution without `~>`, with the line in the
 * message.
 */
export function parseCritic(text: string): { constructs: CriticConstruct[]; unclosed: number } {
  const code = codeRanges(text);
  const inCode = (p: number): boolean => code.some((r) => r.start <= p && p < r.end);
  const constructs: CriticConstruct[] = [];
  let unclosed = 0;
  let from = 0;
  for (;;) {
    OPEN.lastIndex = from;
    const m = OPEN.exec(text);
    if (!m) break;
    const start = m.index;
    if (inCode(start)) {
      from = start + 1;
      continue;
    }
    const mark = m[1]!;
    const close = text.indexOf(CLOSE[mark]!, start + 3);
    if (close < 0) {
      unclosed++;
      from = start + 3;
      continue;
    }
    const content = text.slice(start + 3, close);
    OPEN.lastIndex = 0;
    if (OPEN.test(content)) {
      throw new AquaMarkError("critic_nesting", `line ${lineOf(text, start)}: CriticMarkup constructs do not nest`);
    }
    const end = close + 3;
    if (mark === "~~") {
      const split = content.indexOf("~>");
      if (split < 0) throw new AquaMarkError("critic_malformed", `line ${lineOf(text, start)}: a substitution needs ~>`);
      constructs.push({ kind: "replace", start, end, text: content.slice(0, split), with: content.slice(split + 2) });
    } else {
      constructs.push({ kind: KIND[mark]!, start, end, text: content });
    }
    from = end;
  }
  return { constructs, unclosed };
}

/** A thread created by `fromCritic`. */
export interface CriticThread {
  token: string;
  shape: ThreadShape;
  /** Comment bodies, in order, trimmed. */
  comments: string[];
}

/**
 * Convert a text in CriticMarkup to AquaMark markers. Each construct and
 * the comment blocks right after it become one thread; a comment block with
 * no construct before it becomes a point comment. Markers are placed under
 * spec 5, so a placement refusal (with its reason as the code) stops the
 * conversion. `mint` supplies new tokens. Pure.
 */
export function fromCritic(text: string, mint: (doc: string) => string): { text: string; threads: CriticThread[]; unclosed: number } {
  const { constructs, unclosed } = parseCritic(text);
  interface Group {
    main: CriticConstruct | null;
    start: number;
    end: number;
    comments: string[];
  }
  const groups: Group[] = [];
  for (const c of constructs) {
    const last = groups[groups.length - 1];
    if (c.kind === "comment") {
      const body = c.text.trim();
      if (last && last.end === c.start) {
        last.end = c.end;
        if (body !== "") last.comments.push(body);
        continue;
      }
      groups.push({ main: null, start: c.start, end: c.end, comments: body === "" ? [] : [body] });
      continue;
    }
    groups.push({ main: c, start: c.start, end: c.end, comments: [] });
  }

  let doc = text;
  const made: CriticThread[] = [];
  for (let i = groups.length - 1; i >= 0; i--) {
    const g = groups[i]!;
    const before = doc.slice(0, g.start);
    const after = doc.slice(g.end);
    const m = g.main;
    const token = mint(doc);
    let placed;
    let shape: ThreadShape;
    try {
      if (!m || (m.kind === "highlight" && m.text === "")) {
        placed = placement.addComment(before + after, { start: g.start, end: g.start }, token);
        shape = "point";
      } else if (m.kind === "highlight") {
        placed = placement.addComment(before + m.text + after, { start: g.start, end: g.start + m.text.length }, token);
        shape = "comment";
      } else {
        const old = m.kind === "insert" ? "" : m.text;
        const now = m.kind === "insert" ? m.text : m.kind === "delete" ? "" : (m.with ?? "");
        if (old === now) {
          // Nothing to suggest: keep the text, drop the construct.
          doc = before + old + after;
          continue;
        }
        placed = placement.addSuggestion(before + old + after, { start: g.start, end: g.start + old.length }, now, token);
        shape = markers.shape(placed.text, token)?.kind ?? "replace";
      }
    } catch (err) {
      if (err instanceof AquaMarkError) {
        throw new AquaMarkError(err.code, `line ${lineOf(text, g.start)}: the construct cannot become markers (${err.code})`);
      }
      throw err;
    }
    const prevEnd = i > 0 ? groups[i - 1]!.end : 0;
    if (placed.text.slice(0, prevEnd) !== doc.slice(0, prevEnd)) {
      throw new AquaMarkError("critic_placement", `line ${lineOf(text, g.start)}: markers would land inside an earlier construct`);
    }
    doc = placed.text;
    made.unshift({ token, shape, comments: g.comments });
  }
  return { text: doc, threads: made, unclosed };
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

/** The result of `convertToCritic`. */
export interface ToCriticResult extends ToCriticText {
  /** The document converted, relative to the root. */
  doc: string;
  /** The file written, relative to the root, or null when the text is only returned. */
  output: string | null;
}

/** The result of `convertFromCritic`. */
export interface FromCriticResult {
  /** The document read, relative to the root. */
  doc: string;
  /** The document written, relative to the root: `doc` itself unless `output` was given. */
  output: string;
  /** The sidecar the threads were written to, or null when no thread was made. */
  sidecar: string | null;
  /** The new threads, in document order. */
  threads: CriticThread[];
  /** Openers with no closer, left as plain text. */
  unclosed: number;
}

async function refuseExisting(ws: Workspace, path: string): Promise<void> {
  if ((await ws.store.size(path)) !== null || (await ws.store.isDirectory(path))) {
    throw new AquaMarkError("exists", `${path} already exists; choose a new file`);
  }
}

/**
 * Convert a document and its threads to CriticMarkup. Without `output`
 * the text is returned and nothing is written. With `output`, a new file is
 * written inside the tree; that is a write, so it needs an actor, and an
 * existing file is never overwritten (`exists`).
 */
export async function convertToCritic(
  ws: Workspace,
  options: { doc: string; output?: string; actor?: ActorInput },
): Promise<ToCriticResult> {
  const output = options.output === undefined ? null : treePath(options.output);
  if (output !== null) toActor(options.actor);
  const doc = treePath(options.doc);
  const text = await readDocument(ws, doc);
  const sidecar = await lookupSidecar(ws, doc);
  // The threads as the merge of comments.jsonl and any conflict copies (spec 8.3); nothing is written to the sidecar.
  const folded = sidecar ? (await threads.readMergedThreads(ws.store, sidecar)).folded : threads.fold("");
  const result = toCritic(text, folded);
  if (output !== null) {
    await refuseExisting(ws, output);
    await ws.store.writeText(output, result.text);
  }
  return { doc, output, ...result };
}

/**
 * Convert a document in CriticMarkup to AquaMark: markers in the text
 * and a new thread per construct, attributed to the actor. Without `output`
 * the document is rewritten in place, after re-reading it (spec 8.5); with
 * `output`, a new document is written there (never over an existing file) and
 * its sidecar gets the threads.
 *
 * Each thread gets an `anchor` line and one `comment` line per comment
 * block. Refuses `critic_nesting`, `critic_malformed`, a placement reason,
 * `body_too_long`, or `unsupported_document` when the document written would
 * be a file whose name ends in `.mdx` (spec 3).
 */
export async function convertFromCritic(
  ws: Workspace,
  options: { doc: string; output?: string; actor: ActorInput },
): Promise<FromCriticResult> {
  const actor: Actor = toActor(options.actor);
  const doc = treePath(options.doc);
  const output = options.output === undefined ? doc : treePath(options.output);
  refuseUnsupportedDocument(output);
  const text = await readDocument(ws, doc);
  if (output !== doc) await refuseExisting(ws, output);
  const existing = output === doc ? await lookupSidecar(ws, doc) : null;
  const taken = existing ? (await threads.readMergedThreads(ws.store, existing)).folded.threads.map((t) => t.token) : [];
  const converted = fromCritic(text, (current) => mintThreadToken(ws, current, taken));
  for (const t of converted.threads) {
    for (const body of t.comments) {
      if (threads.codePointLength(body) > threads.LIMITS.body) {
        throw new AquaMarkError("body_too_long", `a comment is over ${threads.LIMITS.body} characters`);
      }
    }
  }
  if (converted.threads.length === 0) {
    return { doc, output, sidecar: existing?.dir ?? null, threads: [], unclosed: converted.unclosed };
  }

  const final = converted.text;
  const scanned = markers.scan(final);
  const plan = converted.threads.map((t) => {
    const segs = scanned.segments.filter((s) => s.token === t.token);
    const first = segs[0];
    let quote = "";
    if (t.shape === "comment") quote = first?.inner ?? "";
    else if (t.shape !== "point") {
      const s = markers.shape(final, t.token);
      quote = s ? (s.kind === "insert" ? s.inserted : s.deleted) : "";
    }
    const anchor: LineFields = {
      kind: "anchor",
      quote: clip(markers.strip(quote), threads.LIMITS.quote),
      heading: clip(headingAt(final, first?.start ?? 0), threads.LIMITS.heading),
      shape: t.shape,
    };
    return { token: t.token, lines: [anchor, ...t.comments.map((body): LineFields => ({ kind: "comment", body }))] };
  });

  if (output === doc) await writeDocument(ws, doc, text, final);
  else {
    await refuseExisting(ws, output);
    await ws.store.writeText(output, final);
  }
  try {
    const sidecar = await threads.ensureSidecar(ws.store, output);
    // Conflict copies' missing lines go in first, then the new threads (spec 8.3).
    await threads.mergeConflictCopies(ws.store, sidecar);
    for (const p of plan) await appendLines(ws, sidecar, p.token, actor, p.lines);
    return { doc, output, sidecar: sidecar.dir, threads: converted.threads, unclosed: converted.unclosed };
  } catch (err) {
    if (output === doc) await rollbackDocument(ws, doc, final, text);
    throw err;
  }
}

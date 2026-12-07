// SPDX-License-Identifier: MIT
/**
 * The block and inline structure placement needs: front matter, lines, fenced
 * code blocks, tables and their cells, inline code spans, links, tags and the
 * other tokens of spec 5.5, and math. It is a small, lenient scanner, not a Markdown parser:
 * it finds what spec 5 names and nothing else.
 */
import type { MathSpan } from "../types.js";
import { mathSpans } from "../render/index.js";

/** One line. `end` excludes the line ending; `next` is where the next line starts. */
export interface Line {
  start: number;
  end: number;
  next: number;
}

/** A fenced code block. Offsets are raw document offsets. */
export interface Fence {
  /** Start of the opening fence line. */
  start: number;
  /** End of the closing fence line, or of the last line of an unclosed block. */
  end: number;
  /** Start of the first content line. */
  contentStart: number;
  /** End of the last content line (equal to `contentStart` when there is none). */
  contentEnd: number;
  /** The info string, trimmed. */
  info: string;
  /** True for a `math` fence. */
  math: boolean;
  closed: boolean;
}

/** A table cell: `start` and `end` are the pipes' inner edges, `content*` the trimmed text. */
export interface Cell {
  start: number;
  end: number;
  contentStart: number;
  contentEnd: number;
}

export interface Row {
  start: number;
  end: number;
  delimiter: boolean;
  cells: Cell[];
}

export interface Table {
  /** Start of the header row's line. */
  start: number;
  /** End of the last row's line, line ending excluded. */
  end: number;
  rows: Row[];
}

/** `unclosed`: an unclosed tag (spec 5, rule 10), from its `<` to the end of its block. */
export type InlineKind = "code" | "comment" | "marker" | "autolink" | "tag" | "unclosed" | "link" | "image" | "wiki" | "url";

export interface InlineToken {
  kind: InlineKind;
  start: number;
  end: number;
  /** For a link or an image: the offset of the `]` that closes its label. */
  labelEnd?: number;
}

/** A math region placement cares about. */
export interface MathRegion {
  kind: "inline" | "display" | "fence";
  start: number;
  end: number;
  /** Where a marker may open inside the content. */
  contentStart: number;
  /** Where a marker may close inside the content. */
  contentEnd: number;
  /** Start of the line the region opens on (for inline math, `start`). */
  extentStart: number;
}

const MARKER_EXACT = /^<!--\/?mica:(?:c|s\+|s-|s):[A-Za-z0-9_-]{6,32}-->$/;
/** A marker-shaped comment with its guard (spec 4.6), if it has one. */
const MARKER_ANY = /(?:&#8288;|\u2060)?<!--\/?mica:(?:c|s\+|s-|s):[A-Za-z0-9_-]{6,32}-->/g;

/** Container prefixes only: indentation, block quote markers and list markers. */
const CONTAINER_PREFIX = /^[ \t]*(?:(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$))[ \t]*)*$/;

export function isContainerPrefix(s: string): boolean {
  return CONTAINER_PREFIX.test(s);
}

export function splitLines(text: string): Line[] {
  const out: Line[] = [];
  let at = 0;
  for (;;) {
    const nl = text.indexOf("\n", at);
    if (nl < 0) {
      out.push({ start: at, end: text.length, next: text.length });
      return out;
    }
    const end = nl > at && text[nl - 1] === "\r" ? nl - 1 : nl;
    out.push({ start: at, end, next: nl + 1 });
    at = nl + 1;
  }
}

const FENCE_OPEN = /^([ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?[ \t]*)(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^([ \t>]*)(`{3,}|~{3,})[ \t]*$/;

function quoteDepth(prefix: string): number {
  let n = 0;
  for (const ch of prefix) if (ch === ">") n++;
  return n;
}

/** Fenced code blocks, in order. Fences inside block quotes and list items are found too. */
export function findFences(text: string, lines: Line[]): Fence[] {
  const out: Fence[] = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i] as Line;
    const open = FENCE_OPEN.exec(text.slice(ln.start, ln.end));
    if (!open) continue;
    const prefix = open[1] as string;
    const run = open[2] as string;
    const info = (open[3] as string).trim();
    if (run[0] === "`" && info.includes("`")) continue;
    const depth = quoteDepth(prefix);
    let close = -1;
    let last = i;
    for (let j = i + 1; j < lines.length; j++) {
      const lj = lines[j] as Line;
      const body = text.slice(lj.start, lj.end);
      if (depth > 0 && quoteDepth(/^[ \t>]*/.exec(body)?.[0] ?? "") < depth) break;
      const c = FENCE_CLOSE.exec(body);
      if (c && quoteDepth(c[1] as string) === depth && (c[2] as string)[0] === run[0] && (c[2] as string).length >= run.length) {
        close = j;
        break;
      }
      last = j;
    }
    const firstContent = i + 1;
    const lastContent = close >= 0 ? close - 1 : last;
    const contentStart = firstContent <= lastContent ? (lines[firstContent] as Line).start : ln.next;
    const contentEnd = firstContent <= lastContent ? (lines[lastContent] as Line).end : contentStart;
    const endLine = lines[close >= 0 ? close : last] as Line;
    out.push({
      start: ln.start,
      end: endLine.end,
      contentStart,
      contentEnd,
      info,
      math: (info.split(/[ \t]/)[0] ?? "").toLowerCase() === "math",
      closed: close >= 0,
    });
    i = close >= 0 ? close : last;
  }
  return out;
}

/** Offsets of the pipes in `[from, to)` that are not escaped with a backslash. */
function pipes(text: string, from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = from; i < to; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "|") out.push(i);
  }
  return out;
}

function trimRange(text: string, start: number, end: number): { contentStart: number; contentEnd: number } {
  let s = start;
  let e = end;
  while (s < e && (text[s] === " " || text[s] === "\t")) s++;
  while (e > s && (text[e - 1] === " " || text[e - 1] === "\t")) e--;
  if (s === e) {
    // An empty cell: a point one space in, when there is one.
    const p = Math.min(start + 1, end);
    return { contentStart: p, contentEnd: p };
  }
  return { contentStart: s, contentEnd: e };
}

/** The cells of a row whose text, after any block quote markers, runs from `from` to `to`. */
function rowCells(text: string, from: number, to: number): Cell[] {
  let s = from;
  let e = to;
  while (s < e && (text[s] === " " || text[s] === "\t")) s++;
  while (e > s && (text[e - 1] === " " || text[e - 1] === "\t")) e--;
  const ps = pipes(text, s, e);
  const leading = ps.length > 0 && ps[0] === s;
  const trailing = ps.length > (leading ? 1 : 0) && ps[ps.length - 1] === e - 1;
  const inner = ps.slice(leading ? 1 : 0, trailing ? -1 : undefined);
  const bounds = [leading ? s : s - 1, ...inner, trailing ? e - 1 : e];
  const cells: Cell[] = [];
  for (let k = 0; k + 1 < bounds.length; k++) {
    const a = (bounds[k] as number) + 1;
    const b = bounds[k + 1] as number;
    cells.push({ start: a, end: b, ...trimRange(text, a, b) });
  }
  return cells;
}

const DELIMITER_ROW = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const BLOCK_START = /^ {0,3}(?:>|#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|(?:[-*_][ \t]*){3,}$)/;

/** Block quote markers at the start of a line, with the one space each may take. */
const QUOTE_PREFIX = /^(?:[ \t]{0,3}>[ \t]?)*/;

/** A line inside its block quotes: how deep they nest, and where its own text starts. */
interface Quoted {
  depth: number;
  from: number;
}

function quoted(text: string, ln: Line): Quoted {
  const prefix = QUOTE_PREFIX.exec(text.slice(ln.start, ln.end))?.[0] ?? "";
  return { depth: quoteDepth(prefix), from: ln.start + prefix.length };
}

/**
 * Tables (GFM): a header row, a delimiter row with as many cells, then body
 * rows. A table may sit inside block quotes: every row then carries the same
 * number of quote markers, and the cells are found in the text after them.
 */
export function findTables(text: string, lines: Line[], skip: (lineIndex: number) => boolean): Table[] {
  const out: Table[] = [];
  for (let i = 0; i + 1 < lines.length; i++) {
    if (skip(i) || skip(i + 1)) continue;
    const head = lines[i] as Line;
    const delim = lines[i + 1] as Line;
    const hq = quoted(text, head);
    const dq = quoted(text, delim);
    if (hq.depth !== dq.depth) continue;
    const delimText = text.slice(dq.from, delim.end);
    if (!delimText.includes("|") || !DELIMITER_ROW.test(delimText)) continue;
    const headText = text.slice(hq.from, head.end);
    if (/^[ \t]*$/.test(headText) || BLOCK_START.test(headText) || pipes(text, hq.from, head.end).length === 0) continue;
    const headCells = rowCells(text, hq.from, head.end);
    const delimCells = rowCells(text, dq.from, delim.end);
    if (headCells.length !== delimCells.length) continue;
    const rows: Row[] = [
      { start: head.start, end: head.end, delimiter: false, cells: headCells },
      { start: delim.start, end: delim.end, delimiter: true, cells: delimCells },
    ];
    let j = i + 2;
    for (; j < lines.length; j++) {
      const ln = lines[j] as Line;
      if (skip(j)) break;
      const q = quoted(text, ln);
      const body = text.slice(q.from, ln.end);
      if (q.depth !== hq.depth || /^[ \t]*$/.test(body) || BLOCK_START.test(body)) break;
      rows.push({ start: ln.start, end: ln.end, delimiter: false, cells: rowCells(text, q.from, ln.end) });
    }
    out.push({ start: head.start, end: (rows[rows.length - 1] as Row).end, rows });
    i = j - 1;
  }
  return out;
}

const ESCAPABLE = /[!-/:-@[-`{-~]/;

// Tags (spec 5, rule 10): raw HTML open, self-closing and closing tags as the
// base syntax defines them, except that a name may also hold dots. A run of
// white space inside a tag may hold one line ending; a blank line ends the
// inline block the scan runs in, so a tag never crosses one.

const TAG_NAME_START = /[A-Za-z]/;
const TAG_NAME_CHAR = /[A-Za-z0-9.-]/;
const ATTRIBUTE_START = /[A-Za-z_:]/;
const ATTRIBUTE_CHAR = /[A-Za-z0-9_.:-]/;
const UNQUOTED_STOP = /[\s"'=<>`]/;

/** The end of a tag, "open" when the text ends while it is still a tag's beginning, or null. */
type TagScan = number | "open" | null;

/** Skip one run of white space holding at most one line ending. */
function tagSpace(s: string, p: number, end: number): { p: number; any: boolean } {
  const from = p;
  while (p < end && (s[p] === " " || s[p] === "\t")) p++;
  if (p < end && s[p] === "\n") p++;
  else if (p + 1 < end && s[p] === "\r" && s[p + 1] === "\n") p += 2;
  else return { p, any: p > from };
  while (p < end && (s[p] === " " || s[p] === "\t")) p++;
  return { p, any: true };
}

/**
 * Scan for a tag whose `<` is `s[at]`, reading no further than `end`. Gives
 * the offset just past its `>`; "open" when `end` comes while the text so far
 * is still the beginning of a tag (a `<` and a name at least); null when the
 * text is not a tag.
 */
function scanTag(s: string, at: number, end: number): TagScan {
  let p = at + 1;
  const closing = s[p] === "/";
  if (closing) p++;
  if (p >= end || !TAG_NAME_START.test(s[p] as string)) return null;
  while (p < end && TAG_NAME_CHAR.test(s[p] as string)) p++;
  if (closing) {
    const w = tagSpace(s, p, end);
    if (w.p >= end) return "open";
    return s[w.p] === ">" ? w.p + 1 : null;
  }
  for (;;) {
    const w = tagSpace(s, p, end);
    if (w.p >= end) return "open";
    const ch = s[w.p] as string;
    if (ch === ">") return w.p + 1;
    if (ch === "/") {
      if (w.p + 1 >= end) return "open";
      return s[w.p + 1] === ">" ? w.p + 2 : null;
    }
    // An attribute: white space before it, a name, and an optional value.
    if (!w.any || !ATTRIBUTE_START.test(ch)) return null;
    p = w.p + 1;
    while (p < end && ATTRIBUTE_CHAR.test(s[p] as string)) p++;
    const eq = tagSpace(s, p, end);
    if (eq.p >= end) return "open";
    if (s[eq.p] !== "=") continue;
    const v = tagSpace(s, eq.p + 1, end);
    if (v.p >= end) return "open";
    const q = s[v.p] as string;
    if (q === '"' || q === "'") {
      const close = s.indexOf(q, v.p + 1);
      if (close < 0 || close >= end) return "open";
      p = close + 1;
      continue;
    }
    p = v.p;
    while (p < end && !UNQUOTED_STOP.test(s[p] as string)) p++;
    if (p === v.p) return null;
  }
}

/** The length of the tag that starts `s`, or 0 when `s` does not start with one. */
export function tagLength(s: string): number {
  if (s[0] !== "<") return 0;
  const r = scanTag(s, 0, s.length);
  return typeof r === "number" ? r : 0;
}

/**
 * The text of `[from, to)` as a tag reads it (spec 5, rule 10): each line
 * after the first without its block quote markers. `raw[k]` is the document
 * offset of `s[k]`, and `raw[s.length]` is `to`. A line with more quote
 * markers than the lines before it opens a nested block quote, which ends the
 * paragraph: `walls` holds, for each such line, the offset in `s` where the
 * line before it ends, and a tag never reads past one.
 */
interface TagView {
  s: string;
  raw: number[];
  walls: number[];
}

function tagView(text: string, from: number, to: number): TagView {
  const raw: number[] = [];
  const walls: number[] = [];
  let s = "";
  const lineEnd = (p: number): number => {
    const nl = text.indexOf("\n", p);
    return nl < 0 || nl > to ? to : nl;
  };
  const firstLine = lineStartOf(text, from);
  let depth = quoteDepth(QUOTE_PREFIX.exec(text.slice(firstLine, lineEnd(firstLine)))?.[0] ?? "");
  let p = from;
  while (p < to) {
    const nl = lineEnd(p);
    const contentEnd = nl > p && text[nl - 1] === "\r" ? nl - 1 : nl;
    const stop = nl < to ? nl + 1 : to;
    const wallAt = s.length + (contentEnd - p);
    s += text.slice(p, stop);
    for (let k = p; k < stop; k++) raw.push(k);
    if (stop >= to) break;
    const prefix = QUOTE_PREFIX.exec(text.slice(stop, lineEnd(stop)))?.[0] ?? "";
    const d = quoteDepth(prefix);
    if (d > depth) {
      walls.push(wallAt);
      depth = d;
    }
    p = stop + prefix.length;
  }
  raw.push(to);
  return { s, raw, walls };
}

/** The index in `view.s` of document offset `p`, which the view holds. */
function viewIndex(view: TagView, p: number): number {
  let lo = 0;
  let hi = view.s.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((view.raw[mid] as number) < p) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

const AUTOLINK = /^<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*>/;
const EMAIL_AUTOLINK = /^<[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*>/;
const BARE_URL_START = /^(?:https?:\/\/|www\.)/i;

/** The end of a `[...]` label starting at `open`, or -1. Brackets nest; escapes count. */
function labelEnd(text: string, open: number, to: number): number {
  let depth = 0;
  for (let i = open; i < to; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "\n" && /^\n[ \t>]*\n/.test(text.slice(i, i + 64))) return -1;
    if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** The end (just past `)`) of a `(...)` destination starting at `open`, or -1. Parentheses nest. */
function destinationEnd(text: string, open: number, to: number): number {
  let depth = 0;
  for (let i = open; i < to; i++) {
    const ch = text[i];
    if (ch === "\\") {
      i++;
      continue;
    }
    if (ch === "\n") return -1;
    if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** The end of a link `[label](destination)` whose `[` is at `open`, or -1. */
function linkEnd(text: string, open: number, to: number): number {
  const close = labelEnd(text, open, to);
  if (close < 0 || text[close + 1] !== "(") return -1;
  return destinationEnd(text, close + 1, to);
}

/** The end of a bare URL starting at `at`, its trailing punctuation left out. */
function bareUrlEnd(text: string, at: number, to: number): number {
  let e = at;
  while (e < to && !/[\s<]/.test(text[e] as string)) e++;
  for (;;) {
    const last = text[e - 1] as string;
    if ("?!.,:*_~'\"".includes(last)) {
      e--;
      continue;
    }
    if (last === ")") {
      const body = text.slice(at, e);
      const opens = body.split("(").length - 1;
      const closes = body.split(")").length - 1;
      if (closes > opens) {
        e--;
        continue;
      }
    }
    if (last === ";") {
      const m = /&[A-Za-z0-9]+;$/.exec(text.slice(at, e));
      if (m) {
        e -= m[0].length;
        continue;
      }
    }
    break;
  }
  const scheme = /^(?:https?:\/\/|www\.)/i.exec(text.slice(at, e))?.[0].length ?? 0;
  return e - at > scheme ? e : -1;
}

/**
 * Inline tokens in `[from, to)`, left to right, the first to start winning.
 * With `links` false only code spans, comments, autolinks and tags are found, and
 * scanning goes on inside link labels. With `block` true, `[from, to)` is a
 * whole inline block, so a tag still open at its end is an unclosed tag, found
 * as one `unclosed` token up to the end of its block; otherwise it is text.
 */
export function inlineTokens(text: string, from: number, to: number, links: boolean, block = false): InlineToken[] {
  const out: InlineToken[] = [];
  let view: TagView | null = null;
  let i = from;
  while (i < to) {
    const ch = text[i] as string;
    if (ch === "\\" && i + 1 < to && ESCAPABLE.test(text[i + 1] as string)) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      let n = 1;
      while (text[i + n] === "`") n++;
      let j = i + n;
      let end = -1;
      while (j < to) {
        if (text[j] !== "`") {
          j++;
          continue;
        }
        let m = 1;
        while (text[j + m] === "`") m++;
        if (m === n && j + m <= to) {
          end = j + m;
          break;
        }
        j += m;
      }
      if (end > 0) {
        out.push({ kind: "code", start: i, end });
        i = end;
      } else {
        i += n;
      }
      continue;
    }
    if (ch === "<") {
      if (text.startsWith("<!--", i)) {
        const close = text.indexOf("-->", i + 4);
        if (close >= 0 && close + 3 <= to) {
          const end = close + 3;
          out.push({ kind: MARKER_EXACT.test(text.slice(i, end)) ? "marker" : "comment", start: i, end });
          i = end;
          continue;
        }
        i++;
        continue;
      }
      const rest = text.slice(i, Math.min(to, i + 2048));
      const auto = AUTOLINK.exec(rest) ?? EMAIL_AUTOLINK.exec(rest);
      if (auto) {
        out.push({ kind: "autolink", start: i, end: i + auto[0].length });
        i += auto[0].length;
        continue;
      }
      if (TAG_NAME_START.test(text[i + 1] ?? "") || (text[i + 1] === "/" && TAG_NAME_START.test(text[i + 2] ?? ""))) {
        view ??= tagView(text, from, to);
        const k = viewIndex(view, i);
        const end = view.walls.find((w) => w > k) ?? view.s.length;
        const tag = scanTag(view.s, k, end);
        if (typeof tag === "number") {
          const e = (view.raw[tag - 1] as number) + 1;
          out.push({ kind: "tag", start: i, end: e });
          i = e;
          continue;
        }
        if (tag === "open" && block) {
          const e = view.raw[end] as number;
          out.push({ kind: "unclosed", start: i, end: e });
          i = e;
          continue;
        }
      }
      i++;
      continue;
    }
    if (links) {
      if (ch === "!" && text[i + 1] === "[" && text[i + 2] !== "[") {
        const end = linkEnd(text, i + 1, to);
        if (end > 0) {
          out.push({ kind: "image", start: i, end, labelEnd: labelEnd(text, i + 1, to) });
          i = end;
          continue;
        }
      }
      if (ch === "[" && text[i + 1] === "[") {
        const close = text.indexOf("]]", i + 2);
        if (close > i + 2 && close + 2 <= to && !text.slice(i + 2, close).includes("\n")) {
          out.push({ kind: "wiki", start: i, end: close + 2 });
          i = close + 2;
          continue;
        }
      }
      if (ch === "[") {
        const end = linkEnd(text, i, to);
        if (end > 0) {
          out.push({ kind: "link", start: i, end, labelEnd: labelEnd(text, i, to) });
          i = end;
          continue;
        }
      }
      if ((ch === "h" || ch === "H" || ch === "w" || ch === "W") && BARE_URL_START.test(text.slice(i, i + 8))) {
        const before = i > from ? (text[i - 1] as string) : " ";
        if (/[\s*_~(]/.test(before)) {
          const end = bareUrlEnd(text, i, to);
          if (end > 0) {
            out.push({ kind: "url", start: i, end });
            i = end;
            continue;
          }
        }
      }
    }
    i++;
  }
  return out;
}

/** Every marker-shaped comment in the document, wherever it is, each with its guard. */
export function markerRanges(text: string): { start: number; end: number }[] {
  return [...text.matchAll(MARKER_ANY)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
}

/** Front matter (spec 5, rule 9). */
export interface FrontMatter {
  /** End of the closing `---` line, line ending excluded. Every offset up to here is in front matter. */
  end: number;
  /** Where the line after the closing line starts. */
  next: number;
  /** The body's start: where the content of the first line after the closing line that holds more than white space begins. */
  bodyStart: number;
}

/** What stands before a line's content: indentation, block quote and list markers, a heading's `#` signs. */
const CONTENT_PREFIX = /^[ \t]*(?:(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$))[ \t]*)*(?:#{1,6}(?:[ \t]+|$))?/;

/**
 * The document's front matter: its first line, after a byte order mark if
 * there is one, is exactly `---`, and a later line is exactly `---`. Null
 * when there is none.
 */
export function findFrontMatter(text: string, lines: Line[]): FrontMatter | null {
  const first = lines[0];
  if (!first || lines.length < 2) return null;
  const opening = text.slice(first.start, first.end);
  if (opening !== "---" && opening !== "\ufeff---") return null;
  for (let i = 1; i < lines.length; i++) {
    const ln = lines[i] as Line;
    if (text.slice(ln.start, ln.end) !== "---") continue;
    let bodyStart = text.length;
    for (let j = i + 1; j < lines.length; j++) {
      const b = lines[j] as Line;
      const body = text.slice(b.start, b.end);
      if (!/\S/.test(body)) continue;
      bodyStart = b.start + (CONTENT_PREFIX.exec(body)?.[0].length ?? 0);
      break;
    }
    return { end: ln.end, next: ln.next, bodyStart };
  }
  return null;
}

/** True when a marker at `p` would stand in front matter. */
export function inFrontMatter(fm: FrontMatter | null, p: number): boolean {
  return fm !== null && (p <= fm.end || p < fm.next);
}

/** The structure of one document, computed once. */
export interface Structure {
  text: string;
  /** The document's front matter, or null. */
  frontMatter: FrontMatter | null;
  lines: Line[];
  fences: Fence[];
  tables: Table[];
  /** Ranges of text whose inline content is scanned: paragraphs, headings and table cells. */
  inlineBlocks: { start: number; end: number }[];
}

const ATX_HEADING = /^[ \t>]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?#{1,6}(?:[ \t]|$)/;
const THEMATIC = /^[ \t>]*(?:[-*_][ \t]*){3,}$/;

export function analyse(text: string): Structure {
  const lines = splitLines(text);
  const frontMatter = findFrontMatter(text, lines);
  // Front matter is data, not Markdown: no fence, table or inline token is found in it.
  const bodyFrom = frontMatter ? lines.findIndex((ln) => ln.start >= frontMatter.next) : 0;
  const firstBody = bodyFrom < 0 ? lines.length : bodyFrom;
  const fences = findFences(text, lines.slice(firstBody));
  const notMarkdown = new Array<boolean>(lines.length).fill(false);
  for (let i = 0; i < firstBody; i++) notMarkdown[i] = true;
  {
    let f = 0;
    lines.forEach((ln, i) => {
      while (f < fences.length && (fences[f] as Fence).end < ln.start) f++;
      const fence = fences[f];
      if (fence && ln.start >= fence.start && ln.start <= fence.end) notMarkdown[i] = true;
    });
  }
  const tables = findTables(text, lines, (i) => notMarkdown[i] === true);
  const tableRowStarts = new Set<number>();
  for (const t of tables) for (const r of t.rows) tableRowStarts.add(r.start);

  const inlineBlocks: { start: number; end: number }[] = [];
  let open: { start: number; end: number } | null = null;
  const flush = (): void => {
    if (open) inlineBlocks.push(open);
    open = null;
  };
  lines.forEach((ln, i) => {
    const body = text.slice(ln.start, ln.end);
    if (notMarkdown[i] || tableRowStarts.has(ln.start) || isContainerPrefix(body) || THEMATIC.test(body)) {
      flush();
      return;
    }
    if (ATX_HEADING.test(body)) {
      flush();
      inlineBlocks.push({ start: ln.start, end: ln.end });
      return;
    }
    if (open) open.end = ln.end;
    else open = { start: ln.start, end: ln.end };
  });
  flush();
  for (const t of tables) {
    for (const r of t.rows) {
      if (r.delimiter) continue;
      for (const c of r.cells) inlineBlocks.push({ start: c.start, end: c.end });
    }
  }
  inlineBlocks.sort((a, b) => a.start - b.start);
  return { text, frontMatter, lines, fences, tables, inlineBlocks };
}

/**
 * One line as spec 5, rule 11 reads it: where its opening syntax ends and its
 * content starts and ends. Offsets are raw document offsets.
 */
export interface LineSyntax {
  start: number;
  /** End of the line, line ending excluded. */
  end: number;
  /** The end of the line's opening syntax: its content's first character. Equal to `start` when it has none. */
  contentStart: number;
  /**
   * The end of its content: trailing white space left out, and for a heading
   * with a closing sequence, everything from the white space before that
   * sequence. Equal to `contentStart` when it has no content.
   */
  contentEnd: number;
  /** A setext underline, a thematic break or a fence line: never wrapped in part. */
  whole: boolean;
  /** Front matter, a fenced block's content, a table row or display math: left to rules 9, 3, 1 and 4. */
  other: boolean;
  /** For a heading with a closing sequence: where its content ends, before the white space ahead of the sequence. */
  closingAt?: number;
}

/** One container marker: a block quote marker, or a list marker and the white space after it. */
const CONTAINER = /^(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]|$))[ \t]*/;
const TASK_BOX = /^\[[ xX]\][ \t]+(?=\S)/;
const ATX_OPENER = /^#{1,6}(?:[ \t]+|$)/;
const THEMATIC_BREAK = /^[ \t]*(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const SETEXT_UNDERLINE = /^[ \t]*(?:=+|-+)[ \t]*$/;
const CLOSING_SEQUENCE = /[ \t]+#+[ \t]*$/;

/**
 * The opening syntax of a line's text (spec 5, rule 11): indentation, block
 * quote markers, list markers, a task box right after a list marker, and a
 * heading's run of `#`, each with the white space after it. Read from the
 * line alone. Returns its length, whether it ends with a heading's `#` run,
 * and whether what follows it is a thematic break.
 */
export function openingSyntax(line: string): { length: number; heading: boolean; thematic: boolean } {
  let i = /^[ \t]*/.exec(line)?.[0].length ?? 0;
  let afterList = false;
  for (;;) {
    const rest = line.slice(i);
    if (THEMATIC_BREAK.test(rest)) return { length: i, heading: false, thematic: true };
    const m = CONTAINER.exec(rest);
    if (!m) break;
    afterList = m[0][0] !== ">";
    i += m[0].length;
  }
  const rest = line.slice(i);
  if (afterList) {
    const box = TASK_BOX.exec(rest);
    if (box) return { length: i + box[0].length, heading: false, thematic: false };
  }
  const h = ATX_OPENER.exec(rest);
  if (h) return { length: i + h[0].length, heading: true, thematic: false };
  return { length: i, heading: false, thematic: false };
}

/** Every line of the document as spec 5, rule 11 reads it. */
export function lineSyntax(s: Structure, math: MathRegion[]): LineSyntax[] {
  const { text, lines } = s;
  const fenceLines = new Set<number>();
  for (const f of s.fences) {
    fenceLines.add(f.start);
    if (f.closed) fenceLines.add(lineStartOf(text, f.end));
  }
  const rowStarts = new Set<number>();
  for (const t of s.tables) for (const r of t.rows) rowStarts.add(r.start);
  const displays = math.filter((m) => m.kind === "display");
  const out: LineSyntax[] = [];
  // Whether the line before holds paragraph text, which a setext underline may follow.
  let paragraphBefore = false;
  for (const ln of lines) {
    const line = text.slice(ln.start, ln.end);
    const trimmedEnd = ln.start + line.replace(/\s+$/, "").length;
    const base = { start: ln.start, end: ln.end, contentStart: ln.start, contentEnd: trimmedEnd, whole: false, other: false };
    const afterParagraph = paragraphBefore;
    paragraphBefore = false;
    const other =
      inFrontMatter(s.frontMatter, ln.start) ||
      rowStarts.has(ln.start) ||
      displays.some((m) => m.extentStart <= ln.start && ln.start <= m.end) ||
      (!fenceLines.has(ln.start) && s.fences.some((f) => f.start <= ln.start && ln.start <= f.end));
    if (other) {
      out.push({ ...base, other: true });
      continue;
    }
    if (fenceLines.has(ln.start)) {
      out.push({ ...base, whole: true });
      continue;
    }
    const open = openingSyntax(line);
    const quoted = /^(?:[ \t]*>[ \t]?)*/.exec(line)?.[0].length ?? 0;
    if (open.thematic || (afterParagraph && SETEXT_UNDERLINE.test(line.slice(quoted)))) {
      out.push({ ...base, whole: true });
      continue;
    }
    const contentStart = ln.start + open.length;
    let contentEnd = Math.max(contentStart, trimmedEnd);
    let closingAt: number | undefined;
    if (open.heading) {
      const content = text.slice(contentStart, ln.end);
      if (/^#+[ \t]*$/.test(content)) closingAt = contentStart;
      else {
        const c = CLOSING_SEQUENCE.exec(content);
        if (c) closingAt = contentStart + c.index;
      }
      if (closingAt !== undefined) contentEnd = closingAt;
    }
    paragraphBefore = !open.heading && contentEnd > contentStart;
    out.push({ ...base, contentStart, contentEnd, ...(closingAt !== undefined ? { closingAt } : {}) });
  }
  return out;
}

/** Inline tokens of the whole document, in its inline blocks only. */
export function documentTokens(s: Structure, links: boolean): InlineToken[] {
  const out: InlineToken[] = [];
  for (const b of s.inlineBlocks) out.push(...inlineTokens(s.text, b.start, b.end, links, true));
  return out;
}

export function lineStartOf(text: string, p: number): number {
  return p <= 0 ? 0 : text.lastIndexOf("\n", p - 1) + 1;
}

function dollarCount(text: string): number {
  let n = 0;
  for (let i = text.indexOf("$"); i >= 0; i = text.indexOf("$", i + 1)) n++;
  return n;
}

/**
 * Math regions: inline and `$$` display spans from the rendering profile,
 * and `math` fences from this module's own fence scan.
 */
export function mathRegions(s: Structure): MathRegion[] {
  const { text } = s;
  const out: MathRegion[] = [];
  for (const f of s.fences) {
    if (!f.math) continue;
    out.push({ kind: "fence", start: f.start, end: f.end, contentStart: f.contentStart, contentEnd: f.contentEnd, extentStart: f.start });
  }
  // A span needs two dollars; without them there is nothing to ask for.
  const spans: MathSpan[] = dollarCount(text) >= 2 ? mathSpans(text) : [];
  for (const sp of spans) {
    if (s.fences.some((f) => sp.start >= f.start && sp.start <= f.end) || inFrontMatter(s.frontMatter, sp.start)) continue;
    if (sp.kind === "inline") {
      out.push({ kind: "inline", start: sp.start, end: sp.end, contentStart: sp.contentStart, contentEnd: sp.contentEnd, extentStart: sp.start });
      continue;
    }
    // Display: a marker may open just past the opening `$$`, and close at the
    // end of the last content line (or before a closing `$$` that shares it).
    const open = text.startsWith("$$", sp.start) ? sp.start : text.indexOf("$$", sp.start);
    const contentStart = open >= 0 && open <= sp.contentStart ? open + 2 : sp.contentStart;
    let contentEnd = sp.contentEnd;
    if (sp.end - 2 >= contentStart && text.startsWith("$$", sp.end - 2)) {
      const closeAt = sp.end - 2;
      const ls = lineStartOf(text, closeAt);
      if (ls > contentStart && isContainerPrefix(text.slice(ls, closeAt))) {
        contentEnd = ls - 1;
        if (text[contentEnd - 1] === "\r") contentEnd--;
      } else {
        contentEnd = closeAt;
      }
    }
    if (contentEnd < contentStart) contentEnd = contentStart;
    out.push({ kind: "display", start: sp.start, end: sp.end, contentStart, contentEnd, extentStart: lineStartOf(text, sp.start) });
  }
  return out.sort((a, b) => a.start - b.start);
}

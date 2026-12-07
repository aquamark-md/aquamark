// SPDX-License-Identifier: MIT
/**
 * Placement (spec 5): where a Writer may put markers so the document renders
 * the same without them.
 *
 * The range functions are pure and never refuse: they return the range a
 * marker pair would enclose. The write functions apply the range rules, insert
 * markers and throw a `PlacementError` when no placement satisfies spec 5.
 */
import { AquaMarkError, type PlacedEdit, type PlacementRefusal, type Range } from "../types.js";
import { GUARD, closeMarker, hasMarkerShape, isToken, markerHits, openMarker, scan } from "../markers/index.js";
import {
  analyse,
  documentTokens,
  inFrontMatter,
  inlineTokens,
  isContainerPrefix,
  lineStartOf,
  lineSyntax,
  markerRanges,
  mathRegions,
  tagLength,
  type Cell,
  type InlineToken,
  type LineSyntax,
  type MathRegion,
  type Structure,
  type Table,
} from "./structure.js";

/** Thrown when a Writer cannot place a marker under spec 5. */
export class PlacementError extends AquaMarkError {
  readonly reason: PlacementRefusal;
  constructor(reason: PlacementRefusal, message: string) {
    super(reason, message);
    this.name = "PlacementError";
    this.reason = reason;
  }
}

interface Span {
  start: number;
  end: number;
}

// ---------------------------------------------------------------------------
// Shared steps
// ---------------------------------------------------------------------------

function clampRange(doc: string, range: Range): Span {
  const fix = (n: number): number => (Number.isFinite(n) ? Math.min(Math.max(Math.trunc(n), 0), doc.length) : 0);
  const start = fix(range.start);
  return { start, end: Math.max(start, fix(range.end)) };
}

/** Markers are not text: an end inside one moves out of it, never into the next character. */
function snapOutOfMarkers(doc: string, r: Span): Span {
  let { start, end } = r;
  for (const m of markerRanges(doc)) {
    if (m.start < start && start < m.end) start = m.end;
    if (m.start < end && end < m.end) end = m.start;
  }
  return { start, end: Math.max(start, end) };
}

/** A line holding nothing but block quote markers. */
const BLANK_QUOTE_LINE = /^[ \t]*(?:>[ \t]*)+$/;

function tableAt(tables: Table[], p: number, includeEnd = false): Table | undefined {
  return tables.find((t) => t.start <= p && (includeEnd ? p <= t.end : p < t.end));
}

/** The cell a range starting at `p` lands in: the cell `p` is in, or the next one. */
function startCell(t: Table, p: number): Cell {
  const rows = t.rows;
  let first = rows.findIndex((r) => p <= r.end);
  if (first < 0) first = rows.length - 1;
  for (let k = first; k < rows.length; k++) {
    const row = rows[k];
    if (!row || row.delimiter) continue;
    for (const c of row.cells) if (k > first || p <= c.contentEnd) return c;
  }
  for (let k = rows.length - 1; k >= 0; k--) {
    const row = rows[k];
    const last = row && !row.delimiter ? row.cells[row.cells.length - 1] : undefined;
    if (last) return last;
  }
  // A table always has a header row with a cell; this is never reached.
  return { start: t.start, end: t.start, contentStart: t.start, contentEnd: t.start };
}

/** The cell whose content holds `p`, ends included. */
function cellHolding(t: Table, p: number): Cell | undefined {
  for (const row of t.rows) {
    if (row.delimiter) continue;
    for (const c of row.cells) if (c.contentStart <= p && p <= c.contentEnd) return c;
  }
  return undefined;
}

/**
 * Inline constructs a comment marker must not cut, as `[inside from, inside
 * to, whole start, whole end]`: code spans, HTML comments, autolinks, wiki
 * links, images, bare URLs and link destinations. A link's label is ordinary
 * text, so only its `](...)` part counts, and its label is scanned in turn.
 */
function anchorBarriers(s: Structure): [number, number, number, number][] {
  const out: [number, number, number, number][] = [];
  const visit = (tokens: InlineToken[]): void => {
    for (const t of tokens) {
      // An unclosed tag is no barrier: a marker there is refused, never moved.
      if (t.kind === "marker" || t.kind === "unclosed") continue;
      if (t.kind === "link" && t.labelEnd !== undefined) {
        out.push([t.labelEnd, t.end, t.start, t.end]);
        visit(inlineTokens(s.text, t.start + 1, t.labelEnd, true));
        continue;
      }
      out.push([t.start, t.end, t.start, t.end]);
    }
  };
  visit(documentTokens(s, true));
  return out;
}


// ---------------------------------------------------------------------------
// Rule 11: a line's opening syntax
// ---------------------------------------------------------------------------

/** The index of the line that holds offset `p`. */
function lineIndexAt(lines: LineSyntax[], p: number): number {
  let lo = 0;
  let hi = lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if ((lines[mid] as LineSyntax).start <= p) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** A line with content: more than white space after its opening syntax, and not a whole line. */
function hasContent(l: LineSyntax): boolean {
  return !l.whole && l.contentEnd > l.contentStart;
}

/** The end of the content of the nearest line before line `i` that has content, or null. Never in front matter. */
function contentEndBefore(s: Structure, lines: LineSyntax[], i: number): number | null {
  for (let j = i - 1; j >= 0; j--) {
    const l = lines[j] as LineSyntax;
    if (inFrontMatter(s.frontMatter, l.start)) return null;
    if (hasContent(l)) return l.contentEnd;
  }
  return null;
}

/** The start of the content of the nearest line after line `i` that has content, or null. */
function contentStartAfter(lines: LineSyntax[], i: number): number | null {
  for (let j = i + 1; j < lines.length; j++) {
    const l = lines[j] as LineSyntax;
    if (hasContent(l)) return l.contentStart;
  }
  return null;
}

/** True when `p` lies on a line's opening syntax: from the line's start to just before its content. */
function onOpeningSyntax(l: LineSyntax, p: number): boolean {
  return !l.other && !l.whole && l.contentStart > l.start && p < l.contentStart;
}

/** True when `p` lies after a heading's content, on its closing sequence or the white space before it. */
function onClosingSequence(l: LineSyntax, p: number): boolean {
  return !l.other && l.closingAt !== undefined && p > l.closingAt;
}

/**
 * Spec 5, rule 11, for a comment: no marker before or inside a line's
 * opening syntax, and none in a heading's closing sequence, a setext
 * underline, a thematic break or a fence line. A start moves forward to the
 * content, an end back to the end of the content of the line before, and a
 * point to the start of the content. A range whose end then comes before its
 * start becomes a point at its original start.
 */
function settleOpeningSyntax(s: Structure, lines: LineSyntax[], r: Span, point: boolean): Span {
  const movePoint = (p: number): number => {
    const i = lineIndexAt(lines, p);
    const l = lines[i] as LineSyntax;
    if (l.whole && !l.other) return contentEndBefore(s, lines, i) ?? contentStartAfter(lines, i) ?? p;
    if (onClosingSequence(l, p)) return l.closingAt as number;
    if (onOpeningSyntax(l, p)) return l.contentStart;
    return p;
  };
  const moveStart = (p: number): number | null => {
    const i = lineIndexAt(lines, p);
    const l = lines[i] as LineSyntax;
    if ((l.whole && !l.other) || onClosingSequence(l, p)) return contentStartAfter(lines, i);
    if (onOpeningSyntax(l, p)) return hasContent(l) ? l.contentStart : contentStartAfter(lines, i);
    return p;
  };
  const moveEnd = (p: number): number | null => {
    const i = lineIndexAt(lines, p);
    const l = lines[i] as LineSyntax;
    if (l.whole && !l.other) return contentEndBefore(s, lines, i);
    if (onClosingSequence(l, p)) return l.closingAt as number;
    if (onOpeningSyntax(l, p)) return contentEndBefore(s, lines, i);
    return p;
  };
  if (point) {
    const p = movePoint(r.start);
    return { start: p, end: p };
  }
  const start = moveStart(r.start);
  const end = moveEnd(r.end);
  if (start === null || end === null || end < start) {
    const p = movePoint(r.start);
    return { start: p, end: p };
  }
  return { start, end };
}

/**
 * Spec 5, rule 11, for a suggestion: where the old and the new text open
 * with the same syntax, that syntax stays outside the markers and only the
 * content is suggested. Likewise at the end, for the line break and opening
 * syntax of the line the range ends in, and for a heading's closing
 * sequence. Any other edit is returned as given.
 */
function shareOpeningSyntax(s: Structure, lines: LineSyntax[], r: Span, replacement: string): { range: Span; replacement: string } {
  const doc = s.text;
  let { start, end } = r;
  let text = replacement;
  const ai = lineIndexAt(lines, start);
  const a = lines[ai] as LineSyntax;
  if (onOpeningSyntax(a, start)) {
    const to = hasContent(a) ? a.contentStart : contentStartAfter(lines, ai);
    if (to !== null && end >= to && text.startsWith(doc.slice(start, to))) {
      text = text.slice(to - start);
      start = to;
    }
  }
  const bi = lineIndexAt(lines, end);
  const b = lines[bi] as LineSyntax;
  if (end > start) {
    // An end right after a line's opening syntax counts too: the text before it is still only syntax.
    const atSyntax = onOpeningSyntax(b, end) || (end === b.contentStart && onOpeningSyntax(b, b.start));
    const to = atSyntax ? contentEndBefore(s, lines, bi) : onClosingSequence(b, end) ? (b.closingAt as number) : null;
    if (to !== null && to >= start) {
      const tail = doc.slice(to, end);
      if (tail !== "" && text.length >= tail.length && text.endsWith(tail)) {
        text = text.slice(0, text.length - tail.length);
        end = to;
      }
    }
  }
  return { range: { start, end }, replacement: text };
}

// ---------------------------------------------------------------------------
// Range functions
// ---------------------------------------------------------------------------

function anchorRangeIn(s: Structure, math: MathRegion[], range: Range): Span {
  const doc = s.text;
  let { start, end } = snapOutOfMarkers(doc, clampRange(doc, range));
  let point = start === end;

  // Rule 9: a range from front matter into the body starts at the body's
  // start. Any other range in front matter is left as it is; addComment
  // refuses it.
  const fm = s.frontMatter;
  if (fm && inFrontMatter(fm, start)) {
    if (point || end <= fm.bodyStart) return { start, end };
    start = fm.bodyStart;
  }

  // Rule 11: never before or inside a line's opening syntax.
  ({ start, end } = settleOpeningSyntax(s, lineSyntax(s, math), { start, end }, point));
  point = start === end;

  // Rule 1: tables.
  const tStart = tableAt(s.tables, start);
  if (tStart) {
    const c = startCell(tStart, start);
    start = Math.min(Math.max(start, c.contentStart), c.contentEnd);
    if (point) end = start;
    else if (!(end > start && end <= c.contentEnd)) end = c.contentEnd;
  } else if (!point) {
    const tEnd = s.tables.find((t) => t.start > start && t.start <= end && end < t.end);
    if (tEnd) {
      // Back off whitespace, and blank lines inside a block quote: a range
      // never ends just after a line's quote markers.
      end = tEnd.start;
      for (;;) {
        while (end > start && /\s/.test(doc[end - 1] as string)) end--;
        const ls = Math.max(lineStartOf(doc, end), start);
        if (ls < end && BLANK_QUOTE_LINE.test(doc.slice(ls, end))) end = ls;
        else break;
      }
    }
  }

  // Rule 2 and rule 4 for inline math: grow to cover a span the range cuts;
  // a point inside one moves before it.
  const grow: [number, number, number, number][] = [
    ...anchorBarriers(s),
    ...math.filter((m) => m.kind === "inline").map((m): [number, number, number, number] => [m.start, m.end, m.start, m.end]),
  ];
  for (const [from, to, wholeStart, wholeEnd] of grow) {
    if (point) {
      if (from < start && start < to) start = end = wholeStart;
      continue;
    }
    if (from < start && start < to) start = wholeStart;
    if (from < end && end < to) end = wholeEnd;
  }

  // Rule 4 for display math and math fences: ends move inside the content.
  for (const m of math) {
    if (m.kind === "inline") continue;
    if (point) {
      if (m.extentStart <= start && start <= m.end) {
        if (start <= m.contentStart) start = m.contentStart;
        else if (start >= m.contentEnd) start = m.contentEnd;
        end = start;
      }
      continue;
    }
    if (m.extentStart <= start && start < m.end) start = m.contentStart;
    if (m.extentStart < end && end <= m.end) end = m.contentEnd;
  }
  return { start, end: Math.max(start, end) };
}

/**
 * Adjust a selection for a comment anchor (spec 5, rules 1 to 4 and 9 to 11):
 *
 * - a range that starts in front matter and ends after the body's start
 *   starts at the body's start; any other range there is returned unchanged,
 *   and `addComment` refuses it;
 * - never before or inside a line's opening syntax (indentation, quote and
 *   list markers, a task box, a heading's `#` run): a start there moves to the
 *   line's content, an end back to the end of the content of the line before,
 *   a point to the start of the content; a heading's closing sequence, a
 *   setext underline, a thematic break and a fence line are never wrapped in
 *   part; a range left with its end before its start becomes a point;
 * - never inside a table's structure: a range that crosses cells shrinks to
 *   the cell it starts in, and a range from outside a table ends before it;
 * - a range that would cut an inline code span grows to cover the whole span;
 * - an end inside inline math moves to the edge of the span; an end inside
 *   display math moves inside its content;
 * - a range that would cut a tag grows to cover the whole tag;
 * - a point inside a code span, inline math or a tag moves before its opening
 *   delimiter.
 *
 * A point (`start === end`) stays a point.
 *
 * Beyond these rules, a range never cuts an HTML comment, an autolink, a
 * wiki link, an image, a bare URL or a link's destination: it grows over
 * them as over a code span, because a marker inside one would change what it
 * renders. A link's label is ordinary text. A range inside a fenced code
 * block's content is returned unchanged (the conformance cases record this);
 * `addComment` refuses to write there. So is an end inside an unclosed tag
 * (spec 5, rule 10), which `addComment` refuses with `inside_tag`.
 */
export function anchorRange(doc: string, range: Range): Range {
  const s = analyse(doc);
  return anchorRangeIn(s, mathRegions(s), range);
}

function suggestionRangeIn(s: Structure, math: MathRegion[], range: Range): Span {
  const doc = s.text;
  let { start, end } = snapOutOfMarkers(doc, clampRange(doc, range));
  const tokens: Span[] = [
    ...documentTokens(s, true).filter((t) => t.kind !== "marker" && t.kind !== "unclosed"),
    ...math.filter((m) => m.kind === "inline"),
  ];
  for (let changed = true; changed; ) {
    changed = false;
    for (const t of tokens) {
      if (start === end) {
        if (t.start < start && start < t.end) {
          start = t.start;
          end = t.end;
          changed = true;
        }
      } else if (start < t.end && end > t.start && (start > t.start || end < t.end)) {
        start = Math.min(start, t.start);
        end = Math.max(end, t.end);
        changed = true;
      }
    }
  }
  return { start, end };
}

/**
 * Widen a selection for a suggestion so it never cuts a token (spec 5.5): a
 * link, image, wiki link, autolink, bare URL, inline code span, HTML comment
 * or tag that the range touches is taken whole. A point inside a token
 * widens to the whole token; a point at a token's first character stays a
 * point. Markers are not tokens. Inline math counts as a token too, so a
 * suggestion never cuts a formula.
 */
export function suggestionRange(doc: string, range: Range): Range {
  const s = analyse(doc);
  return suggestionRangeIn(s, mathRegions(s), range);
}

// ---------------------------------------------------------------------------
// Write functions
// ---------------------------------------------------------------------------

function checkInputs(doc: string, range: Range, token: string): void {
  if (typeof doc !== "string") throw new AquaMarkError("invalid_document", "the document is not text");
  if (
    !Number.isInteger(range.start) ||
    !Number.isInteger(range.end) ||
    range.start < 0 ||
    range.end > doc.length ||
    range.start > range.end
  ) {
    throw new PlacementError("out_of_bounds", "the range is outside the document");
  }
  if (!isToken(token)) throw new AquaMarkError("invalid_token", "not a well-formed token");
  if (new RegExp(`<!--/?mica:(?:c|s\\+|s-|s):${token}-->`).test(doc)) {
    throw new AquaMarkError("token_in_use", "the document already holds markers with this token");
  }
}

function lineEndAt(doc: string, p: number): number {
  const nl = doc.indexOf("\n", p);
  const e = nl < 0 ? doc.length : nl;
  return e > p && doc[e - 1] === "\r" ? e - 1 : e;
}

/** True when only indentation and container markers stand before `p` on its line. */
function atLineContentStart(doc: string, p: number): boolean {
  return isContainerPrefix(doc.slice(lineStartOf(doc, p), p));
}

function oddBackslashesBefore(doc: string, p: number): boolean {
  let n = 0;
  while (p - n - 1 >= 0 && doc[p - n - 1] === "\\") n++;
  return n % 2 === 1;
}

/** True when `p` is in text that is shown literally: fence content or display math content. */
function inLiteral(s: Structure, math: MathRegion[], p: number): boolean {
  return (
    s.fences.some((f) => f.contentStart <= p && p <= f.contentEnd && f.contentStart < f.contentEnd) ||
    math.some((m) => m.kind !== "inline" && m.contentStart <= p && p <= m.contentEnd)
  );
}

/** A marker in a table row at the start of a line's content would open the row: refuse it. */
function refuseRowStart(s: Structure, math: MathRegion[], p: number): void {
  const doc = s.text;
  if (atLineContentStart(doc, p) && lineEndAt(doc, p) > p && !inLiteral(s, math, p) && tableAt(s.tables, p, true)) {
    throw new PlacementError("table_structure", "a marker would open a table row");
  }
}

/**
 * Keep a comment's markers off a backslash that would escape them, and out
 * of a table row's start. The markers otherwise stay where the selection
 * starts and ends, even at the start of a line: a guard (spec 5, rule 7)
 * keeps such a line rendering as it did.
 */
function settleComment(s: Structure, math: MathRegion[], r: Span): Span {
  const doc = s.text;
  let { start, end } = r;
  const point = start === end;
  refuseRowStart(s, math, start);
  if (oddBackslashesBefore(doc, start) && !inLiteral(s, math, start)) start--;
  if (point) return { start, end: start };
  refuseRowStart(s, math, end);
  if (end - 1 >= start && oddBackslashesBefore(doc, end) && !inLiteral(s, math, end)) end--;
  return { start, end };
}

/** A marker just written: where it is in the new text, and where it went in the old one. */
interface Written {
  /** Offset of its first character in the new text. */
  at: number;
  /** Offset just past it in the new text. */
  end: number;
  /** The offset in the original document it was written at. */
  orig: number;
}

/** The spans of the markers of `text`, each with its guard if it has one. */
function hitSpans(text: string): Span[] {
  return markerHits(text).map((h) => ({ start: h.start, end: h.end }));
}

/**
 * True when document text follows `p` on its line: something other than white
 * space, markers and their guards (spec 5, rule 7).
 */
function textFollows(text: string, p: number, spans: Span[]): boolean {
  const lineEnd = lineEndAt(text, p);
  let at = p;
  for (const m of spans) {
    if (m.end <= at || m.start >= lineEnd) continue;
    if (/\S/.test(text.slice(at, Math.max(at, m.start)))) return true;
    at = Math.max(at, m.end);
  }
  return /\S/.test(text.slice(at, lineEnd));
}

const QUOTE_ONLY_PREFIX = /^[ \t]*(?:>[ \t]*)*/;

/**
 * True when the line holding `at`, markers and guards aside, is one tag, whole
 * on that line, after nothing but indentation and block quote markers, and
 * the line before is blank, holds only block quote markers, or does not
 * exist. The base syntax reads such a line as raw HTML with or without a
 * marker at its start, so the marker needs no guard (spec 5, rule 7).
 */
function loneTagLine(text: string, at: number, spans: Span[]): boolean {
  const ls = lineStartOf(text, at);
  const le = lineEndAt(text, at);
  let line = "";
  let from = ls;
  for (const m of spans) {
    if (m.end <= from || m.start >= le) continue;
    line += text.slice(from, Math.max(from, m.start));
    from = Math.max(from, m.end);
  }
  line += text.slice(from, le);
  const rest = line.slice(QUOTE_ONLY_PREFIX.exec(line)?.[0].length ?? 0);
  const tag = tagLength(rest);
  if (tag === 0 || /\S/.test(rest.slice(tag))) return false;
  if (ls === 0) return true;
  const prev = text.slice(lineStartOf(text, ls - 1), ls - 1).replace(/\r$/, "");
  return /^[ \t]*$/.test(prev) || BLANK_QUOTE_LINE.test(prev);
}

/**
 * True when a marker at `at` (ending at `end`) begins its line's content and
 * document text follows it, unless that text is a tag alone on its line.
 */
function needsGuard(text: string, at: number, end: number, spans: Span[]): boolean {
  return atLineContentStart(text, at) && textFollows(text, end, spans) && !loneTagLine(text, at, spans);
}

/**
 * Write a guard before each marker just written that begins its line's
 * content with document text after it (spec 5, rule 7), and move the
 * returned range past the guards before it. Other markers are left alone.
 */
function withGuards(s: Structure, math: MathRegion[], placed: PlacedEdit, written: Written[]): PlacedEdit {
  const spans = hitSpans(placed.text);
  const need = written.filter((w) => !inLiteral(s, math, w.orig) && needsGuard(placed.text, w.at, w.end, spans));
  if (need.length === 0) return placed;
  let text = placed.text;
  for (const w of [...need].sort((a, b) => b.at - a.at)) text = text.slice(0, w.at) + GUARD + text.slice(w.at);
  // A guard goes before its marker, so it moves only what lies after the marker's start.
  const shift = (q: number): number => q + GUARD.length * need.filter((w) => w.at < q).length;
  return { text, range: { start: shift(placed.range.start), end: shift(placed.range.end) }, token: placed.token };
}

/** Spec 5, rule 9: no marker in front matter. */
function refuseFrontMatter(s: Structure, start: number): void {
  if (inFrontMatter(s.frontMatter, start)) {
    throw new AquaMarkError("inside_front_matter", "a marker would land in the document's front matter");
  }
}

/**
 * Spec 5, rule 10: no marker from just after an unclosed tag's `<` to the end
 * of its block, that end included.
 */
function refuseUnclosedTags(s: Structure, positions: number[]): void {
  for (const t of documentTokens(s, true)) {
    if (t.kind !== "unclosed") continue;
    if (positions.some((p) => t.start < p && p <= t.end)) {
      throw new AquaMarkError("inside_tag", "a marker would land inside a tag that is not closed");
    }
  }
}

function refuseCodeBlocks(s: Structure, positions: number[]): void {
  for (const f of s.fences) {
    for (const p of positions) {
      const onFence = f.start <= p && p <= f.end;
      const inMathContent = f.math && f.contentStart <= p && p <= f.contentEnd;
      if (onFence && !inMathContent) {
        throw new PlacementError("inside_code_block", "a marker would land inside a fenced code block");
      }
    }
  }
}

/**
 * Wrap a range in a comment anchor pair for `token`, after `anchorRange`.
 * A point becomes a point comment.
 *
 * The markers stay where the range starts and ends. One that begins a line's
 * content, with document text after it on that line, gets a guard
 * (`&#8288;`, spec 5 rule 7), so the line does not become an HTML block.
 * The returned `range` excludes guards as well as markers.
 *
 * @throws PlacementError when the anchor cannot be placed under spec 5:
 *   `out_of_bounds` for a bad range, `inside_code_block` when an end lies in
 *   a fenced code block (a `math` fence's content excepted, as the cases
 *   record), `table_structure` when a marker would have to open a table row.
 * @throws AquaMarkError `inside_front_matter` when the range starts in front
 *   matter and does not reach past the body's start (spec 5, rule 9), and
 *   `inside_tag` when an end, or the point, lies after an unclosed tag's `<`
 *   and at or before the end of its block (spec 5, rule 10).
 */
export function addComment(doc: string, range: Range, token: string): PlacedEdit {
  checkInputs(doc, range, token);
  const s = analyse(doc);
  const math = mathRegions(s);
  const anchored = anchorRangeIn(s, math, range);
  refuseFrontMatter(s, anchored.start);
  const r = settleComment(s, math, anchored);
  refuseCodeBlocks(s, [r.start, r.end]);
  refuseUnclosedTags(s, [r.start, r.end]);
  const open = openMarker("c", token);
  const close = closeMarker("c", token);
  const text = doc.slice(0, r.start) + open + doc.slice(r.start, r.end) + close + doc.slice(r.end);
  const closeAt = r.end + open.length;
  return withGuards(s, math, { text, range: { start: r.start + open.length, end: closeAt }, token }, [
    { at: r.start, end: r.start + open.length, orig: r.start },
    { at: closeAt, end: closeAt + close.length, orig: r.end },
  ]);
}

/** The region each pending suggestion covers, markers included. */
function suggestionRegions(doc: string): Span[] {
  const byToken = new Map<string, Span>();
  for (const seg of scan(doc).segments) {
    if (seg.kind === "c") continue;
    const have = byToken.get(seg.token);
    if (!have) byToken.set(seg.token, { start: seg.start, end: seg.end });
    else byToken.set(seg.token, { start: Math.min(have.start, seg.start), end: Math.max(have.end, seg.end) });
  }
  return [...byToken.values()];
}

function refuseTables(s: Structure, w: Span, inserted: string): void {
  const doc = s.text;
  const ends = [w.start, w.end];
  const cells = ends.map((p) => {
    const t = tableAt(s.tables, p, true);
    if (!t) return null;
    const c = cellHolding(t, p);
    if (!c || (atLineContentStart(doc, p) && lineEndAt(doc, p) > p)) {
      throw new PlacementError("table_structure", "a marker would land in a table's structure");
    }
    return c;
  });
  const [a, b] = cells;
  if ((a === null) !== (b === null) || (a && b && a !== b)) {
    throw new PlacementError("table_structure", "the suggestion crosses a table's structure");
  }
  if (a && (/[\r\n]/.test(inserted) || /(^|[^\\])(\\\\)*\|/.test(inserted))) {
    throw new PlacementError("table_structure", "the suggested text would break the table");
  }
}

/**
 * Write a suggestion that replaces the text in `range` with `replacement`,
 * after `suggestionRange`. Opening syntax that the old and new text share at
 * either end stays outside the markers (spec 5, rule 11); an edit that
 * changes a line's opening syntax is written as given. An empty range with text is an insertion; a
 * non-empty range with empty `replacement` is a deletion; otherwise a
 * replacement: an `s-` pair immediately followed by an `s+` pair with the same
 * token (spec 4.3). When widening takes in a whole token, the inserted text
 * is the widened text with the original range replaced by `replacement`, so
 * the `s+` pair holds the whole new token.
 *
 * The returned `range` covers the inserted text (for a deletion, the deleted
 * text) inside the new document, markers and guards excluded. A marker that
 * begins a line's content, with document text after it on that line, gets a
 * guard (spec 5, rule 7).
 *
 * @throws PlacementError `inside_suggestion` if the range touches an existing
 *   suggestion (spec 5.6), or another refusal under spec 5: `out_of_bounds`,
 *   `empty_range` when there is nothing to change, `inside_code_block`, and
 *   `table_structure` when the suggestion would cross or break a table.
 * @throws AquaMarkError `inside_front_matter` when the range starts in front
 *   matter (spec 5, rule 9), and `inside_tag` when an end of the widened
 *   range lies after an unclosed tag's `<` and at or before the end of its
 *   block (spec 5, rule 10).
 */
export function addSuggestion(doc: string, range: Range, replacement: string, token: string): PlacedEdit {
  checkInputs(doc, range, token);
  if (typeof replacement !== "string") throw new AquaMarkError("invalid_replacement", "the replacement is not text");
  if (hasMarkerShape(replacement)) {
    throw new AquaMarkError("marker_in_text", "the replacement holds a marker");
  }
  if (range.start === range.end && replacement === "") {
    throw new PlacementError("empty_range", "there is no text to insert or delete");
  }
  const s = analyse(doc);
  const math = mathRegions(s);
  // Spec 5, rule 9: a suggestion that starts in front matter is refused, never moved.
  refuseFrontMatter(s, snapOutOfMarkers(doc, range).start);
  // Rule 11: opening syntax the old and new text share stays outside the markers.
  const shared = shareOpeningSyntax(s, lineSyntax(s, math), snapOutOfMarkers(doc, range), replacement);
  const r = shared.range;
  replacement = shared.replacement;
  const w = suggestionRangeIn(s, math, r);

  for (const reg of suggestionRegions(doc)) {
    const touches = w.start === w.end ? reg.start < w.start && w.start < reg.end : w.start < reg.end && w.end > reg.start;
    if (touches) throw new PlacementError("inside_suggestion", "the range touches a pending suggestion");
  }
  refuseCodeBlocks(s, [w.start, w.end]);
  refuseUnclosedTags(s, [w.start, w.end]);

  const unmark = (t: string): string => t.replace(/(?:&#8288;|\u2060)?<!--\/?mica:(?:c|s\+|s-|s):[A-Za-z0-9_-]{6,32}-->/g, "");
  const deleted = doc.slice(w.start, w.end);
  const inserted = unmark(doc.slice(w.start, r.start)) + replacement + unmark(doc.slice(r.end, w.end));
  refuseTables(s, w, inserted);
  if (deleted === inserted) throw new PlacementError("empty_range", "the suggestion changes nothing");

  // Each marker is written with the offset of the original document it
  // stands at, which decides whether its text is literal there.
  let text = doc.slice(0, w.start);
  const written: Written[] = [];
  let marked: Range = { start: w.start, end: w.start };
  const put = (marker: string, orig: number): void => {
    written.push({ at: text.length, end: text.length + marker.length, orig });
    text += marker;
  };
  const close = closeMarker("s", token);
  if (deleted !== "") {
    put(openMarker("s-", token), w.start);
    marked = { start: text.length, end: text.length + deleted.length };
    text += deleted;
    put(close, w.end);
  }
  if (inserted !== "") {
    const at = deleted === "" ? w.start : w.end;
    put(openMarker("s+", token), at);
    marked = { start: text.length, end: text.length + inserted.length };
    text += inserted;
    put(close, at);
  }
  text += doc.slice(w.end);
  return withGuards(s, math, { text, range: marked, token }, written);
}

/**
 * The markers of `doc` that need a guard (spec 5, rule 7) and have none: each
 * begins its line's content with document text after it on that line. Gives
 * the offset of each marker's first character, in document order. Markers in
 * a fenced code block or in display math are left out: their text is shown
 * literally. So are markers in front matter, which is not Markdown, and a
 * marker before a tag alone on its line. A close marker whose token is never opened is not a marker
 * (spec 4.2) and is left out too.
 */
export function unguardedMarkers(doc: string): number[] {
  if (typeof doc !== "string") throw new AquaMarkError("invalid_document", "the document is not text");
  const hits = markerHits(doc);
  if (hits.length === 0) return [];
  const s = analyse(doc);
  const math = mathRegions(s);
  const literal = (p: number): boolean =>
    s.fences.some((f) => f.start <= p && p <= f.end) || inLiteral(s, math, p) || inFrontMatter(s.frontMatter, p);
  const spans = hits.map((h) => ({ start: h.start, end: h.end }));
  return hits.filter((h) => h.guard === 0 && needsGuard(doc, h.start, h.end, spans) && !literal(h.start)).map((h) => h.start);
}

/**
 * Add every missing guard to `doc` (spec 5, rule 8): a guard, as the entity
 * `&#8288;`, before each marker `unguardedMarkers` reports. Nothing else
 * changes. Returns the new text and the number of guards added.
 */
export function addMissingGuards(doc: string): { text: string; added: number } {
  const at = unguardedMarkers(doc);
  let text = doc;
  for (let i = at.length - 1; i >= 0; i--) text = text.slice(0, at[i]) + GUARD + text.slice(at[i]);
  return { text, added: at.length };
}

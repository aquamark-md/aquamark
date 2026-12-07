// SPDX-License-Identifier: MIT
/**
 * Placement (spec 5): where a Writer may put markers so the document renders
 * the same without them.
 *
 * The range functions are pure and never refuse: they return the range a
 * marker pair would enclose. The write functions apply the range rules, insert
 * markers and throw a `PlacementError` when no placement satisfies spec 5.
 */
import { AquaMarkError, type MarkerKind, type PlacedEdit, type PlacementRefusal, type Range } from "../types.js";
import { closeMarker, hasMarkerShape, isToken, openMarker, scan } from "../markers/index.js";
import {
  analyse,
  documentTokens,
  inlineTokens,
  isContainerPrefix,
  lineStartOf,
  markerRanges,
  mathRegions,
  type Cell,
  type InlineToken,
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
      if (t.kind === "marker") continue;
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
// Range functions
// ---------------------------------------------------------------------------

function anchorRangeIn(s: Structure, math: MathRegion[], range: Range): Span {
  const doc = s.text;
  let { start, end } = snapOutOfMarkers(doc, clampRange(doc, range));
  const point = start === end;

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
 * Adjust a selection for a comment anchor (spec 5, rules 1 to 4):
 *
 * - never inside a table's structure: a range that crosses cells shrinks to
 *   the cell it starts in, and a range from outside a table ends before it;
 * - a range that would cut an inline code span grows to cover the whole span;
 * - an end inside inline math moves to the edge of the span; an end inside
 *   display math moves inside its content;
 * - a point inside a code span or inline math moves before its opening
 *   delimiter.
 *
 * A point (`start === end`) stays a point.
 *
 * Beyond the four rules, a range never cuts an HTML comment, an autolink, a
 * wiki link, an image, a bare URL or a link's destination: it grows over
 * them as over a code span, because a marker inside one would change what it
 * renders. A link's label is ordinary text. A range inside a fenced code
 * block's content is returned unchanged (the conformance cases record this);
 * `addComment` refuses to write there.
 */
export function anchorRange(doc: string, range: Range): Range {
  const s = analyse(doc);
  return anchorRangeIn(s, mathRegions(s), range);
}

function suggestionRangeIn(s: Structure, math: MathRegion[], range: Range): Span {
  const doc = s.text;
  let { start, end } = snapOutOfMarkers(doc, clampRange(doc, range));
  const tokens: Span[] = [
    ...documentTokens(s, true).filter((t) => t.kind !== "marker"),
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
 * link, image, wiki link, autolink, bare URL, inline code span or HTML
 * comment that the range touches is taken whole. A point inside a token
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

const SETEXT_OR_BREAK = /^[ \t>]*(?:(?:[-*_][ \t]*){3,}|=+[ \t]*|-+[ \t]*)$/;
const HEADING_CLOSE = /^[ \t>]*#{1,6}(?:[ \t].*)?[ \t]#+[ \t]*$/;

/** True when a marker written at the end of the line ending at `q` would change how it renders. */
function unsafeLineEnd(s: Structure, math: MathRegion[], q: number, body: string): boolean {
  return (
    s.fences.some((f) => f.start <= q && q <= f.end) ||
    s.tables.some((t) => t.start <= q && q <= t.end) ||
    math.some((m) => m.kind !== "inline" && m.extentStart <= q && q <= m.end) ||
    SETEXT_OR_BREAK.test(body) ||
    HEADING_CLOSE.test(body)
  );
}

/**
 * Where a marker that would open a line can go instead: the end of the last
 * line before it that is not blank, or failing that a blank line between.
 * Null when there is no such place.
 */
function placeBeforeLine(s: Structure, math: MathRegion[], p: number): number | null {
  const doc = s.text;
  let ls = lineStartOf(doc, p);
  let blank: number | null = null;
  while (ls > 0) {
    let q = ls - 1;
    if (doc[q - 1] === "\r") q--;
    const pls = lineStartOf(doc, q);
    const body = doc.slice(pls, q);
    if (isContainerPrefix(body)) {
      if (blank === null) blank = q;
      ls = pls;
      continue;
    }
    if (unsafeLineEnd(s, math, q, body)) return blank;
    // A hard break's trailing spaces, or its backslash, stay after the marker.
    while (q > pls && (doc[q - 1] === " " || doc[q - 1] === "\t")) q--;
    if (oddBackslashesBefore(doc, q)) q--;
    return q;
  }
  return blank;
}

/**
 * A marker at the start of a line's content would begin an HTML block and
 * change how the line renders. Move such a marker to the end of the line
 * before, and keep markers off a backslash that would escape them.
 */
function guardComment(s: Structure, math: MathRegion[], r: Span): Span {
  const doc = s.text;
  let { start, end } = r;
  const point = start === end;
  const needsMove = (p: number): boolean =>
    atLineContentStart(doc, p) && lineEndAt(doc, p) > p && !inLiteral(s, math, p);

  if (needsMove(start)) {
    if (tableAt(s.tables, start, true)) throw new PlacementError("table_structure", "a marker would open a table row");
    const q = placeBeforeLine(s, math, start);
    if (q !== null) start = q;
  }
  if (oddBackslashesBefore(doc, start) && !inLiteral(s, math, start)) start--;
  if (point) return { start, end: start };

  if (needsMove(end)) {
    if (tableAt(s.tables, end, true)) throw new PlacementError("table_structure", "a marker would open a table row");
    const q = placeBeforeLine(s, math, end);
    if (q !== null && q >= start) end = q;
  }
  if (end - 1 >= start && oddBackslashesBefore(doc, end) && !inLiteral(s, math, end)) end--;
  return { start, end };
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
 * A marker is never written at the start of a line's content, where it would
 * begin an HTML block: it moves to the end of the line before (past any blank
 * lines), and the anchored range then starts or ends with that line break.
 *
 * @throws PlacementError when the anchor cannot be placed under spec 5:
 *   `out_of_bounds` for a bad range, `inside_code_block` when an end lies in
 *   a fenced code block (a `math` fence's content excepted, as the cases
 *   record), `table_structure` when a marker would have to open a table row.
 */
export function addComment(doc: string, range: Range, token: string): PlacedEdit {
  checkInputs(doc, range, token);
  const s = analyse(doc);
  const math = mathRegions(s);
  const r = guardComment(s, math, anchorRangeIn(s, math, range));
  refuseCodeBlocks(s, [r.start, r.end]);
  const open = openMarker("c", token);
  const close = closeMarker("c", token);
  const text = doc.slice(0, r.start) + open + doc.slice(r.start, r.end) + close + doc.slice(r.end);
  return { text, range: { start: r.start + open.length, end: r.end + open.length }, token };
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
 * after `suggestionRange`. An empty range with text is an insertion; a
 * non-empty range with empty `replacement` is a deletion; otherwise a
 * replacement: an `s-` pair immediately followed by an `s+` pair with the same
 * token (spec 4.3). When widening takes in a whole token, the inserted text
 * is the widened text with the original range replaced by `replacement`, so
 * the `s+` pair holds the whole new token.
 *
 * The returned `range` covers the inserted text (for a deletion, the deleted
 * text) inside the new document, markers excluded.
 *
 * @throws PlacementError `inside_suggestion` if the range touches an existing
 *   suggestion (spec 5.6), or another refusal under spec 5: `out_of_bounds`,
 *   `empty_range` when there is nothing to change, `inside_code_block`, and
 *   `table_structure` when the suggestion would cross or break a table.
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
  const r = snapOutOfMarkers(doc, range);
  const w = suggestionRangeIn(s, math, r);

  for (const reg of suggestionRegions(doc)) {
    const touches = w.start === w.end ? reg.start < w.start && w.start < reg.end : w.start < reg.end && w.end > reg.start;
    if (touches) throw new PlacementError("inside_suggestion", "the range touches a pending suggestion");
  }
  refuseCodeBlocks(s, [w.start, w.end]);

  const unmark = (t: string): string => t.replace(/<!--\/?mica:(?:c|s\+|s-|s):[A-Za-z0-9_-]{6,32}-->/g, "");
  const deleted = doc.slice(w.start, w.end);
  const inserted = unmark(doc.slice(w.start, r.start)) + replacement + unmark(doc.slice(r.end, w.end));
  refuseTables(s, w, inserted);
  if (deleted === inserted) throw new PlacementError("empty_range", "the suggestion changes nothing");

  const before = doc.slice(0, w.start);
  const after = doc.slice(w.end);
  const pair = (kind: MarkerKind, inner: string): string => openMarker(kind, token) + inner + closeMarker("s", token);
  if (deleted === "") {
    const open = openMarker("s+", token);
    return {
      text: before + pair("s+", inserted) + after,
      range: { start: w.start + open.length, end: w.start + open.length + inserted.length },
      token,
    };
  }
  if (inserted === "") {
    const open = openMarker("s-", token);
    return {
      text: before + pair("s-", deleted) + after,
      range: { start: w.start + open.length, end: w.start + open.length + deleted.length },
      token,
    };
  }
  const del = pair("s-", deleted);
  const insStart = w.start + del.length + openMarker("s+", token).length;
  return {
    text: before + del + pair("s+", inserted) + after,
    range: { start: insStart, end: insStart + inserted.length },
    token,
  };
}

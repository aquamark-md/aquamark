// SPDX-License-Identifier: MIT
/**
 * A small block scanner for the rendering profile. It follows the container
 * and leaf rules of the base syntax closely enough to tell what is code, what
 * is a block quote, what is a table and what is paragraph text, and it knows
 * the profile's own block constructs (`$$` display math). It builds no tree
 * and keeps no text beyond what each block needs; every piece of text it
 * returns carries the source offset of its first character.
 */
import type { AlertType, MathSpan } from "../types.js";

/** A piece of source text and the offset of its first character. */
export interface Seg {
  text: string;
  start: number;
}

/** A source line as a block sees it: container prefixes and leading indentation removed. */
export interface LineSeg extends Seg {
  /** 1-based line number. */
  lineNo: number;
  /** Offset of the first character of the source line. */
  lineStart: number;
  /** Offset of the line break ending the source line, or the end of the document. */
  lineEnd: number;
  /** The container prefix (block-quote markers, list indentation) of this line, as written. */
  prefix: string;
}

export interface ParaBlock {
  kind: "para";
  lines: LineSeg[];
}

export interface HeadingBlock {
  kind: "heading";
  content: Seg;
}

export interface TableBlock {
  kind: "table";
  header: LineSeg;
  delim: LineSeg;
  rows: LineSeg[];
  /** True when this table's header row directly followed another table's last line. */
  split: boolean;
}

export interface FenceBlock {
  kind: "fence";
  info: string;
  lineNo: number;
  /** Offset of the first fence character of the opening line. */
  markerStart: number;
  /** Offset of the end of the opening line (before its line break). */
  openEnd: number;
  lines: Seg[];
  /** Offset just past the closing fence characters, or null when the fence was never closed. */
  closeEnd: number | null;
  /** Offset of the end of the last line the fence holds. */
  lastEnd: number;
}

export interface DisplayBlock {
  kind: "display";
  span: MathSpan;
}

export interface OtherBlock {
  kind: "other";
}

export type Block = ParaBlock | HeadingBlock | TableBlock | FenceBlock | DisplayBlock | OtherBlock;

export interface Scan {
  /** Leaf blocks in document order. */
  blocks: Block[];
  /** One entry per block quote, in the order the quotes open. */
  quotes: (AlertType | null)[];
}

// ---------------------------------------------------------------------------
// Line-level helpers
// ---------------------------------------------------------------------------

interface Pos {
  pos: number;
  col: number;
}

interface Indent extends Pos {
  cols: number;
}

function indentAt(raw: string, pos: number, col: number): Indent {
  let p = pos;
  let c = col;
  while (p < raw.length) {
    const ch = raw[p];
    if (ch === " ") c++;
    else if (ch === "\t") c += 4 - (c % 4);
    else break;
    p++;
  }
  return { pos: p, col: c, cols: c - col };
}

function consumeCols(raw: string, pos: number, col: number, n: number): Pos {
  let p = pos;
  let c = col;
  while (p < raw.length && c - col < n) {
    const ch = raw[p];
    if (ch === " ") c++;
    else if (ch === "\t") c += 4 - (c % 4);
    else break;
    p++;
  }
  return { pos: p, col: c };
}

function isBlankFrom(raw: string, pos: number): boolean {
  for (let i = pos; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== " " && ch !== "\t") return false;
  }
  return true;
}

function afterQuoteMarker(raw: string, gt: number, col: number): Pos {
  let pos = gt + 1;
  let c = col + 1;
  const ch = raw[pos];
  if (ch === " ") {
    pos++;
    c++;
  } else if (ch === "\t") {
    pos++;
    c += 4 - (c % 4);
  }
  return { pos, col: c };
}

const ALERT = /^ {0,3}\[!(note|tip|important|warning|caution)\][ \t]*$/i;

function alertOf(firstLine: string): AlertType | null {
  const m = ALERT.exec(firstLine);
  return m ? (m[1]!.toLowerCase() as AlertType) : null;
}

const THEMATIC = /^(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const SETEXT = /^(?:=+|-+)[ \t]*$/;
const ATX = /^(#{1,6})(?=[ \t]|$)/;
const FENCE = /^(`{3,}|~{3,})(.*)$/;

interface ListMarker {
  contentPos: number;
  contentCol: number;
  blank: boolean;
  ordered: boolean;
  num: number;
}

function listMarkerAt(raw: string, q: number, col: number): ListMarker | null {
  const rest = raw.slice(q);
  if (THEMATIC.test(rest)) return null;
  let width: number;
  let ordered = false;
  let num = 0;
  const bullet = rest[0];
  if (bullet === "-" || bullet === "+" || bullet === "*") {
    width = 1;
  } else {
    const m = /^(\d{1,9})[.)]/.exec(rest);
    if (!m) return null;
    width = m[0].length;
    ordered = true;
    num = Number(m[1]);
  }
  const after = q + width;
  const next = raw[after];
  if (next !== undefined && next !== " " && next !== "\t") return null;
  const markerCol = col + width;
  if (isBlankFrom(raw, after)) {
    return { contentPos: raw.length, contentCol: markerCol + 1, blank: true, ordered, num };
  }
  const ind = indentAt(raw, after, markerCol);
  if (ind.cols >= 5) {
    // Content is indented code: the item's content starts one column after the marker.
    const one = consumeCols(raw, after, markerCol, 1);
    return { contentPos: one.pos, contentCol: markerCol + 1, blank: false, ordered, num };
  }
  return { contentPos: ind.pos, contentCol: ind.col, blank: false, ordered, num };
}

// HTML block starts (base syntax types 1 to 7). Comment markers of the format
// are invisible and never start an HTML block.
const HTML_BLOCK_NAMES =
  "address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h1|h2|h3|h4|h5|h6|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|search|section|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul";
const HTML_STARTS: [RegExp, RegExp | null][] = [
  [/^<(?:script|pre|style|textarea)(?:[ \t>]|$)/i, /<\/(?:script|pre|style|textarea)>/i],
  [/^<!--(?!\/?mica:)/, /-->/],
  [/^<\?/, /\?>/],
  [/^<![A-Za-z]/, />/],
  [/^<!\[CDATA\[/, /\]\]>/],
  [new RegExp(`^</?(?:${HTML_BLOCK_NAMES})(?:[ \\t]|/?>|$)`, "i"), null],
];
const ATTR = `(?:[ \\t]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[ \\t]*=[ \\t]*(?:[^ \\t"'=<>\`]+|'[^']*'|"[^"]*"))?)`;
const HTML_TYPE7 = new RegExp(`^(?:<[A-Za-z][A-Za-z0-9-]*${ATTR}*[ \\t]*/?>|</[A-Za-z][A-Za-z0-9-]*[ \\t]*>)[ \\t]*$`);

function htmlStart(text: string, canBeType7: boolean): { end: RegExp | null } | null {
  for (const [start, end] of HTML_STARTS) if (start.test(text)) return { end };
  if (canBeType7 && HTML_TYPE7.test(text) && !/^<\/?(?:script|style|pre|textarea)\b/i.test(text)) return { end: null };
  return null;
}

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

/** True when the text holds a `|` not escaped by a backslash. */
export function hasUnescapedPipe(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") i++;
    else if (ch === "|") return true;
  }
  return false;
}

/** Split a table row into cells: unescaped pipes separate them; one leading and one trailing pipe are dropped. */
export function splitCells(row: Seg): Seg[] {
  const text = row.text;
  let from = 0;
  let to = text.length;
  while (to > from && (text[to - 1] === " " || text[to - 1] === "\t")) to--;
  while (from < to && (text[from] === " " || text[from] === "\t")) from++;
  if (text[from] === "|") from++;
  if (to > from && text[to - 1] === "|") {
    let bs = 0;
    for (let k = to - 2; k >= from && text[k] === "\\"; k--) bs++;
    if (bs % 2 === 0) to--;
  }
  const cells: Seg[] = [];
  let cellStart = from;
  const push = (end: number): void => {
    let a = cellStart;
    let b = end;
    while (a < b && (text[a] === " " || text[a] === "\t")) a++;
    while (b > a && (text[b - 1] === " " || text[b - 1] === "\t")) b--;
    cells.push({ text: text.slice(a, b), start: row.start + a });
  };
  for (let i = from; i < to; i++) {
    const ch = text[i];
    if (ch === "\\") i++;
    else if (ch === "|") {
      push(i);
      cellStart = i + 1;
    }
  }
  push(to);
  return cells;
}

function delimiterCells(text: string): number {
  if (!text.includes("|")) return 0;
  const cells = splitCells({ text, start: 0 });
  for (const c of cells) if (!/^:?-+:?$/.test(c.text)) return 0;
  return cells.length;
}

// ---------------------------------------------------------------------------
// Display math helpers
// ---------------------------------------------------------------------------

/** Index of a closing `$$` at the end of the text (trailing whitespace allowed), or null. */
function closingDollars(text: string): number | null {
  let e = text.length;
  while (e > 0 && (text[e - 1] === " " || text[e - 1] === "\t")) e--;
  if (e < 2 || text[e - 1] !== "$" || text[e - 2] !== "$") return null;
  const k = e - 2;
  let bs = 0;
  for (let i = k - 1; i >= 0 && text[i] === "\\"; i--) bs++;
  return bs % 2 === 0 ? k : null;
}

/** Join segments with line breaks, keeping a map from each character back to its source offset. */
export interface Region {
  text: string;
  /** `map[i]` is the source offset of `text[i]`; `map[text.length]` is the end. */
  map: number[];
}

export function joinSegs(segs: readonly Seg[]): Region {
  let text = "";
  const map: number[] = [];
  segs.forEach((s, k) => {
    if (k > 0) {
      const prev = segs[k - 1]!;
      text += "\n";
      map.push(prev.start + prev.text.length);
    }
    text += s.text;
    for (let i = 0; i < s.text.length; i++) map.push(s.start + i);
  });
  const last = segs[segs.length - 1];
  map.push(last ? last.start + last.text.length : 0);
  return { text, map };
}

function isSpace(ch: string | undefined): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

// ---------------------------------------------------------------------------
// The scanner
// ---------------------------------------------------------------------------

type Container = { kind: "quote" } | { kind: "item"; width: number };

interface ParaLeaf {
  kind: "para";
  lines: LineSeg[];
}
interface TableLeaf {
  kind: "table";
  table: TableBlock;
}
interface FenceLeaf {
  kind: "fence";
  ch: string;
  len: number;
  indent: number;
  block: FenceBlock;
}
interface HtmlLeaf {
  kind: "html";
  end: RegExp | null;
}
interface CodeLeaf {
  kind: "icode";
}
interface DisplayLeaf {
  kind: "display";
  /** The paragraph the display interrupted, emitted before it or merged back on failure. */
  stashed: LineSeg[];
  /** The lines as paragraph text, in case the display never closes. */
  asPara: LineSeg[];
  segs: Seg[];
  start: number;
}
type Leaf = ParaLeaf | TableLeaf | FenceLeaf | HtmlLeaf | CodeLeaf | DisplayLeaf | null;

interface RawLine {
  raw: string;
  start: number;
  end: number;
  no: number;
}

class Scanner {
  blocks: Block[] = [];
  quotes: (AlertType | null)[] = [];
  private stack: Container[] = [];
  private leaf: Leaf = null;

  run(src: string): Scan {
    let start = 0;
    let no = 1;
    while (start <= src.length) {
      let nl = src.indexOf("\n", start);
      if (nl < 0) nl = src.length;
      const end = nl > start && src[nl - 1] === "\r" ? nl - 1 : nl;
      this.line({ raw: src.slice(start, end), start, end, no });
      if (nl >= src.length) break;
      start = nl + 1;
      no++;
    }
    this.closeLeaf();
    return { blocks: this.blocks, quotes: this.quotes };
  }

  private line(l: RawLine): void {
    const { raw } = l;
    let pos = 0;
    let col = 0;
    let matched = 0;
    for (const c of this.stack) {
      if (c.kind === "quote") {
        const ind = indentAt(raw, pos, col);
        if (ind.cols > 3 || raw[ind.pos] !== ">") break;
        ({ pos, col } = afterQuoteMarker(raw, ind.pos, ind.col));
      } else if (!isBlankFrom(raw, pos)) {
        const ind = indentAt(raw, pos, col);
        if (ind.cols < c.width) break;
        ({ pos, col } = consumeCols(raw, pos, col, c.width));
      }
      matched++;
    }
    const all = matched === this.stack.length;

    const leaf = this.leaf;
    if (leaf?.kind === "fence") {
      if (all) return this.fenceLine(leaf, l, pos, col);
      this.closeLeaf();
    } else if (leaf?.kind === "html") {
      if (all) {
        if (leaf.end ? leaf.end.test(raw.slice(pos)) : isBlankFrom(raw, pos)) this.leaf = null;
        return;
      }
      this.closeLeaf();
    } else if (leaf?.kind === "display") {
      if (all) {
        if (this.displayLine(leaf, l, pos)) return;
      } else this.failDisplay(leaf);
    } else if (leaf?.kind === "icode") {
      if (all && (isBlankFrom(raw, pos) || indentAt(raw, pos, col).cols >= 4)) return;
      this.closeLeaf();
    }

    // New containers.
    const paraLike = this.leaf?.kind === "para" || this.leaf?.kind === "table";
    const opened: { c: Container; first: string }[] = [];
    let p = pos;
    let c = col;
    for (;;) {
      const ind = indentAt(raw, p, c);
      if (ind.cols >= 4) break;
      const q = ind.pos;
      if (raw[q] === ">") {
        const after = afterQuoteMarker(raw, q, ind.col);
        opened.push({ c: { kind: "quote" }, first: raw.slice(after.pos) });
        p = after.pos;
        c = after.col;
        continue;
      }
      const item = listMarkerAt(raw, q, ind.col);
      if (item) {
        if (opened.length === 0 && paraLike && (item.blank || (item.ordered && item.num !== 1))) break;
        opened.push({ c: { kind: "item", width: item.contentCol - c }, first: "" });
        p = item.contentPos;
        c = item.contentCol;
        continue;
      }
      break;
    }

    // A lazy continuation line of a paragraph.
    if (
      !all &&
      opened.length === 0 &&
      this.leaf?.kind === "para" &&
      !isBlankFrom(raw, p) &&
      !this.interruptsParagraph(raw, p, c)
    ) {
      this.leaf.lines.push(this.lineSeg(l, p));
      return;
    }

    if (!all || opened.length > 0) {
      this.closeLeaf();
      this.stack.length = matched;
    }
    for (const o of opened) {
      this.stack.push(o.c);
      if (o.c.kind === "quote") this.quotes.push(alertOf(o.first));
    }
    this.leafLine(l, p, c);
  }

  private lineSeg(l: RawLine, p: number): LineSeg {
    const ind = indentAt(l.raw, p, 0);
    return {
      text: l.raw.slice(ind.pos),
      start: l.start + ind.pos,
      lineNo: l.no,
      lineStart: l.start,
      lineEnd: l.end,
      prefix: l.raw.slice(0, p),
    };
  }

  private interruptsParagraph(raw: string, p: number, c: number): boolean {
    const ind = indentAt(raw, p, c);
    if (ind.cols >= 4) return false;
    const t = raw.slice(ind.pos);
    if (FENCE.test(t) && !(t[0] === "`" && /`/.test(FENCE.exec(t)![2]!))) return true;
    if (ATX.test(t) || THEMATIC.test(t)) return true;
    if (htmlStart(t, false)) return true;
    return this.displayStart(t, true) !== null;
  }

  private leafLine(l: RawLine, p: number, c: number): void {
    const { raw } = l;
    const leaf = this.leaf;
    if (isBlankFrom(raw, p)) {
      if (leaf?.kind === "para" || leaf?.kind === "table") this.closeLeaf();
      return;
    }
    const ind = indentAt(raw, p, c);
    const seg = this.lineSeg(l, p);
    if (ind.cols >= 4) {
      if (leaf?.kind === "para") leaf.lines.push(seg);
      else if (leaf?.kind === "table") leaf.table.rows.push(seg);
      else {
        this.closeLeaf();
        this.leaf = { kind: "icode" };
      }
      return;
    }
    const q = ind.pos;
    const t = raw.slice(q);

    const fence = FENCE.exec(t);
    if (fence && !(fence[1]![0] === "`" && fence[2]!.includes("`"))) {
      this.closeLeaf();
      this.leaf = {
        kind: "fence",
        ch: fence[1]![0]!,
        len: fence[1]!.length,
        indent: ind.cols,
        block: {
          kind: "fence",
          info: fence[2]!.trim(),
          lineNo: l.no,
          markerStart: l.start + q,
          openEnd: l.end,
          lines: [],
          closeEnd: null,
          lastEnd: l.end,
        },
      };
      return;
    }

    const atx = ATX.exec(t);
    if (atx) {
      this.closeLeaf();
      let a = atx[0].length;
      let b = t.length;
      while (a < b && (t[a] === " " || t[a] === "\t")) a++;
      while (b > a && (t[b - 1] === " " || t[b - 1] === "\t")) b--;
      let k = b;
      while (k > a && t[k - 1] === "#") k--;
      if (k < b && (k === a || t[k - 1] === " " || t[k - 1] === "\t")) {
        b = k;
        while (b > a && (t[b - 1] === " " || t[b - 1] === "\t")) b--;
      }
      this.blocks.push({ kind: "heading", content: { text: t.slice(a, b), start: l.start + q + a } });
      return;
    }

    const paraLike = leaf?.kind === "para" || leaf?.kind === "table";
    const html = htmlStart(t, !paraLike);
    if (html) {
      this.closeLeaf();
      this.blocks.push({ kind: "other" });
      if (!(html.end && html.end.test(t))) this.leaf = { kind: "html", end: html.end };
      return;
    }

    if (leaf?.kind === "table") {
      const table = leaf.table;
      const last = table.rows[table.rows.length - 1];
      const n = delimiterCells(t);
      if (last && n > 0 && n === splitCells(last).length) {
        table.rows.pop();
        this.closeLeaf();
        this.leaf = { kind: "table", table: { kind: "table", header: last, delim: seg, rows: [], split: true } };
        return;
      }
      table.rows.push(seg);
      return;
    }

    const display = this.displayStart(t, leaf?.kind === "para");
    if (display) {
      const stashed = leaf?.kind === "para" ? leaf.lines : [];
      this.leaf = null;
      const d: DisplayLeaf = {
        kind: "display",
        stashed,
        asPara: [seg],
        segs: [{ text: t.slice(2), start: l.start + q + 2 }],
        start: l.start + q,
      };
      if (display.single) {
        const content = t.slice(2, 2 + display.single);
        d.segs = [{ text: content, start: l.start + q + 2 }];
        this.finishDisplay(d, l.start + q + 2 + display.single + 2);
      } else {
        this.leaf = d;
      }
      return;
    }

    if (leaf?.kind === "para") {
      const lastLine = leaf.lines[leaf.lines.length - 1]!;
      const n = delimiterCells(t);
      if (n > 0 && n === splitCells(lastLine).length) {
        leaf.lines.pop();
        this.closeLeaf();
        this.leaf = { kind: "table", table: { kind: "table", header: lastLine, delim: seg, rows: [], split: false } };
        return;
      }
      if (SETEXT.test(t)) {
        this.closeLeaf();
        return;
      }
    }

    if (THEMATIC.test(t)) {
      this.closeLeaf();
      this.blocks.push({ kind: "other" });
      return;
    }

    if (leaf?.kind === "para") leaf.lines.push(seg);
    else {
      this.closeLeaf();
      this.leaf = { kind: "para", lines: [seg] };
    }
  }

  /**
   * Whether text at a block start opens display math. `single` is the length of
   * the content when the opening line also closes it.
   */
  private displayStart(t: string, inPara: boolean): { single: number | null } | null {
    if (!t.startsWith("$$") || t[2] === "$") return null;
    const after = t.slice(2);
    const close = closingDollars(after);
    if (close !== null) {
      if (after.slice(0, close).trim() === "") return null;
      return { single: close };
    }
    if (inPara && after.trim() !== "") return null;
    return { single: null };
  }

  private displayLine(d: DisplayLeaf, l: RawLine, pos: number): boolean {
    const { raw } = l;
    if (isBlankFrom(raw, pos)) {
      this.failDisplay(d);
      return false;
    }
    d.asPara.push(this.lineSeg(l, pos));
    const text = raw.slice(pos);
    const close = closingDollars(text);
    if (close !== null) {
      d.segs.push({ text: text.slice(0, close), start: l.start + pos });
      this.leaf = null;
      this.finishDisplay(d, l.start + pos + close + 2);
      return true;
    }
    d.segs.push({ text, start: l.start + pos });
    return true;
  }

  private finishDisplay(d: DisplayLeaf, end: number): void {
    const region = joinSegs(d.segs);
    let a = 0;
    let b = region.text.length;
    while (a < b && isSpace(region.text[a])) a++;
    while (b > a && isSpace(region.text[b - 1])) b--;
    if (a === b) {
      this.failDisplay(d);
      return;
    }
    if (d.stashed.length > 0) this.blocks.push({ kind: "para", lines: d.stashed });
    this.blocks.push({
      kind: "display",
      span: {
        kind: "display",
        tex: region.text.slice(a, b),
        start: d.start,
        end,
        contentStart: d.start + 2,
        contentEnd: region.map[b - 1]! + 1,
      },
    });
  }

  private failDisplay(d: DisplayLeaf): void {
    this.leaf = { kind: "para", lines: [...d.stashed, ...d.asPara] };
  }

  private fenceLine(f: FenceLeaf, l: RawLine, pos: number, col: number): void {
    const { raw } = l;
    const ind = indentAt(raw, pos, col);
    if (ind.cols <= 3) {
      let k = ind.pos;
      while (raw[k] === f.ch) k++;
      if (k - ind.pos >= f.len && isBlankFrom(raw, k)) {
        f.block.closeEnd = l.start + k;
        f.block.lastEnd = l.end;
        this.blocks.push(f.block);
        this.leaf = null;
        return;
      }
    }
    const r = consumeCols(raw, pos, col, f.indent);
    f.block.lines.push({ text: raw.slice(r.pos), start: l.start + r.pos });
    f.block.lastEnd = l.end;
  }

  private closeLeaf(): void {
    const leaf = this.leaf;
    this.leaf = null;
    if (!leaf) return;
    switch (leaf.kind) {
      case "para":
        if (leaf.lines.length > 0) this.blocks.push({ kind: "para", lines: leaf.lines });
        break;
      case "table":
        this.blocks.push(leaf.table);
        break;
      case "fence":
        this.blocks.push(leaf.block);
        break;
      case "display":
        this.failDisplay(leaf);
        this.closeLeaf();
        break;
      case "icode":
        this.blocks.push({ kind: "other" });
        break;
      case "html":
        break;
    }
  }
}

/** Scan a document into leaf blocks and block quotes. */
export function scanBlocks(src: string): Scan {
  return new Scanner().run(src);
}

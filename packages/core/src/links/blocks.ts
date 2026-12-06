// SPDX-License-Identifier: MIT
/**
 * A small line scanner for the block structure links care about: fenced code
 * blocks, indented code blocks, headings (ATX and setext, inside block quotes
 * and list items too) and link reference definitions.
 *
 * It reads the way CommonMark reads for ordinary documents. It is not a full
 * parser: container handling is approximate (block quote markers and list
 * markers are stripped from the start of a line, and lines inside a list item
 * may be indented freely).
 */

/** One line of a document, with its offsets. */
export interface Line {
  /** 0-based index. */
  index: number;
  /** Offset of the line's first character. */
  start: number;
  /** The line without its line ending. */
  text: string;
}

export interface HeadingBlock {
  /** 0-based index of the heading's first line. */
  line: number;
  /** The heading's raw inline content. */
  text: string;
}

export interface FenceBlock {
  /** 0-based index of the opening fence line. */
  line: number;
}

/** A block-level item that links care about, in document order. */
export type BlockItem = ({ type: "heading" } & HeadingBlock) | ({ type: "fence" } & FenceBlock);

export interface BlockScan {
  lines: Line[];
  items: BlockItem[];
  /** For each line, true when it is code (fence lines included) or a link reference definition. */
  masked: boolean[];
  /** Normalized labels of link reference definitions. */
  definitions: Set<string>;
}

/** Split a document into lines, dropping `\r` before `\n`. */
export function splitLines(text: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  let index = 0;
  for (;;) {
    const nl = text.indexOf("\n", start);
    const end = nl === -1 ? text.length : nl;
    let lineText = text.slice(start, end);
    if (lineText.endsWith("\r")) lineText = lineText.slice(0, -1);
    lines.push({ index, start, text: lineText });
    if (nl === -1) break;
    start = nl + 1;
    index++;
  }
  return lines;
}

/** Normalize a link label as CommonMark matches them: case-folded, inner whitespace collapsed. */
export function normalizeLabel(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE_MARKER = /^ {0,3}> ?/;
const LIST_MARKER = /^ {0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)/;
const FENCE_OPEN = /^(`{3,}|~{3,})(.*)$/;
const ATX = /^ {0,3}(#{1,6})(?=[ \t]|$)(.*)$/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;
const DEFINITION = /^ {0,3}\[((?:[^\]\\]|\\.)+)\]:[ \t]*\S/;

interface Stripped {
  /** The line's content after container markers. */
  text: string;
  /** Number of block quote markers stripped. */
  quotes: number;
  /** True when a list marker was stripped. */
  listItem: boolean;
}

function stripContainers(text: string): Stripped {
  let rest = text;
  let quotes = 0;
  let listItem = false;
  for (;;) {
    const q = QUOTE_MARKER.exec(rest);
    if (q) {
      rest = rest.slice(q[0].length);
      quotes++;
      continue;
    }
    if (THEMATIC_BREAK.test(rest)) break;
    const l = LIST_MARKER.exec(rest);
    if (l) {
      rest = rest.slice(l[0].length);
      listItem = true;
      continue;
    }
    break;
  }
  return { text: rest, quotes, listItem };
}

function stripQuotes(text: string, count: number): string | null {
  let rest = text;
  for (let i = 0; i < count; i++) {
    const q = QUOTE_MARKER.exec(rest);
    if (!q) return null;
    rest = rest.slice(q[0].length);
  }
  return rest;
}

function indentWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    if (ch === " ") width++;
    else if (ch === "\t") width += 4 - (width % 4);
    else break;
  }
  return width;
}

function isBlank(text: string): boolean {
  return /^[ \t]*$/.test(text);
}

/** The heading text of an ATX heading line's remainder: trimmed, closing `#`s removed. */
function atxText(rest: string): string {
  let text = rest.trim();
  if (/^#+$/.test(text)) return "";
  text = text.replace(/[ \t]+#+$/, "");
  return text.trim();
}

/** Scan a document's blocks. */
export function scanBlocks(markdown: string): BlockScan {
  const lines = splitLines(markdown);
  const masked = lines.map(() => false);
  const items: BlockItem[] = [];
  const definitions = new Set<string>();

  let fence: { char: string; length: number; quotes: number } | null = null;
  let paragraph: { line: number; parts: string[]; quotes: number } | null = null;
  let inList = false;
  let prevBlank = true;

  for (const line of lines) {
    if (fence) {
      masked[line.index] = true;
      const inner = stripQuotes(line.text, fence.quotes);
      if (inner === null) {
        // A lazy line outside the quote ends the fence; read it again as an ordinary line.
        fence = null;
        masked[line.index] = false;
      } else {
        const close = /^[ \t]*(`+|~+)[ \t]*$/.exec(inner);
        if (close && close[1]![0] === fence.char && close[1]!.length >= fence.length) fence = null;
        continue;
      }
    }

    const stripped = stripContainers(line.text);
    const content = stripped.text;
    if (isBlank(content)) {
      paragraph = null;
      prevBlank = true;
      continue;
    }

    if (stripped.listItem) inList = true;
    else if (prevBlank && stripped.quotes === 0 && indentWidth(content) === 0) inList = false;
    prevBlank = false;

    const indent = indentWidth(content);
    if (indent >= 4 && !inList && !stripped.listItem && paragraph === null) {
      masked[line.index] = true;
      continue;
    }

    const body = inList || stripped.listItem ? content.replace(/^[ \t]+/, "") : content.replace(/^ {0,3}/, "");

    const open = FENCE_OPEN.exec(body);
    if (open && (indent < 4 || inList || stripped.listItem) && !(open[1]![0] === "`" && open[2]!.includes("`"))) {
      fence = { char: open[1]![0]!, length: open[1]!.length, quotes: stripped.quotes };
      masked[line.index] = true;
      items.push({ type: "fence", line: line.index });
      paragraph = null;
      continue;
    }

    const atx = ATX.exec(body);
    if (atx) {
      items.push({ type: "heading", line: line.index, text: atxText(atx[2]!) });
      paragraph = null;
      continue;
    }

    if (paragraph && !stripped.listItem && stripped.quotes === paragraph.quotes && SETEXT.test(body)) {
      items.push({ type: "heading", line: paragraph.line, text: paragraph.parts.join("\n").trim() });
      paragraph = null;
      continue;
    }

    if (THEMATIC_BREAK.test(body)) {
      paragraph = null;
      continue;
    }

    if (paragraph === null) {
      const def = DEFINITION.exec(body);
      if (def) {
        const label = def[1]!;
        if (!label.startsWith("^")) definitions.add(normalizeLabel(label));
        masked[line.index] = true;
        continue;
      }
      paragraph = { line: line.index, parts: [body.trim()], quotes: stripped.quotes };
    } else {
      paragraph.parts.push(body.trim());
    }
  }

  return { lines, items, masked, definitions };
}

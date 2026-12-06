// SPDX-License-Identifier: MIT
/**
 * Finding top-level fenced code blocks the way CommonMark does.
 *
 * Spec 9.1 says the recipe is the first *top-level* fenced block whose info
 * string is `mica-recipe`, "read as CommonMark reads them". Deciding whether a
 * fence line is top-level needs the block structure around it: a fence inside
 * another fence, a block quote, a list item or an HTML block is not top-level,
 * and a line indented four or more columns is not a fence at all. This file is
 * a small line-by-line block parser that follows the CommonMark 0.31 block
 * rules (container matching, lazy continuation, the paragraph interruption
 * rules, tab stops of four columns) far enough to answer that question. It
 * builds no tree and keeps no text except the fences it reports.
 */

/** A fenced code block that sits directly in the document, not in any container. */
export interface TopLevelFence {
  /** The info string, trimmed. */
  info: string;
  /** Offset of the start of the opening fence line. */
  start: number;
  /** Offset of the end of the opening fence line's text (before its line ending). */
  openTextEnd: number;
  /** Offset just past the opening fence line's ending. */
  contentStart: number;
  /** Offset of the start of the closing fence line, or the end of the document when unclosed. */
  contentEnd: number;
  /** Offset of the end of the closing fence line's text (before its line ending); for an unclosed block, the end of the text without a final line ending. */
  textEnd: number;
  /** Offset just past the closing fence line's ending, or the end of the document. */
  end: number;
  closed: boolean;
  /** The opening fence line's own line ending ("" when it has none). */
  openEol: string;
}

interface Line {
  text: string;
  start: number;
  /** Offset just past the line ending. */
  end: number;
  eol: string;
}

/** Split into lines on LF, CRLF and lone CR, keeping offsets. */
export function splitLines(doc: string): Line[] {
  const lines: Line[] = [];
  let start = 0;
  const n = doc.length;
  let i = 0;
  while (i < n) {
    const c = doc.charCodeAt(i);
    if (c === 10 || c === 13) {
      const eolLen = c === 13 && doc.charCodeAt(i + 1) === 10 ? 2 : 1;
      lines.push({ text: doc.slice(start, i), start, end: i + eolLen, eol: doc.slice(i, i + eolLen) });
      i += eolLen;
      start = i;
    } else {
      i++;
    }
  }
  if (start < n) lines.push({ text: doc.slice(start), start, end: n, eol: "" });
  return lines;
}

interface Container {
  kind: "quote" | "item";
  /** For an item: the columns its content is indented by. */
  contentIndent: number;
  hasChildren: boolean;
}

type Leaf =
  | { kind: "none" }
  | { kind: "paragraph" }
  | { kind: "indented" }
  | { kind: "html"; type: number }
  | {
      kind: "fence";
      ch: string;
      len: number;
      topLevel: boolean;
      info: string;
      line: Line;
    };

const BLOCK_TAGS = new Set(
  (
    "address article aside base basefont blockquote body caption center col colgroup dd details dialog dir div dl dt " +
    "fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe legend li link " +
    "main menu menuitem nav noframes ol optgroup option p param search section summary table tbody td tfoot th thead " +
    "title tr track ul"
  ).split(" "),
);

const ATTRIBUTE = String.raw`(?:\s+[a-zA-Z_:][a-zA-Z0-9_.:-]*(?:\s*=\s*(?:[^"'=<>\x60\x00-\x20]+|'[^']*'|"[^"]*"))?)`;
const OPEN_TAG = String.raw`<[A-Za-z][A-Za-z0-9-]*${ATTRIBUTE}*\s*/?>`;
const CLOSE_TAG = String.raw`</[A-Za-z][A-Za-z0-9-]*\s*>`;
const HTML_TYPE_7 = new RegExp(String.raw`^(?:${OPEN_TAG}|${CLOSE_TAG})\s*$`);

const HTML_CLOSE: Record<number, RegExp> = {
  1: /<\/(?:script|pre|style|textarea)>/i,
  2: /-->/,
  3: /\?>/,
  4: />/,
  5: /\]\]>/,
};

/** Which HTML block (types 1 to 7) a line starting at `<` opens, or 0. */
function htmlBlockStart(rest: string, interruptsParagraph: boolean): number {
  if (/^<(?:script|pre|style|textarea)(?:\s|>|$)/i.test(rest)) return 1;
  if (rest.startsWith("<!--")) return 2;
  if (rest.startsWith("<?")) return 3;
  if (/^<![A-Za-z]/.test(rest)) return 4;
  if (rest.startsWith("<![CDATA[")) return 5;
  const m = /^<\/?([A-Za-z][A-Za-z0-9-]*)(?:\s|\/?>|$)/.exec(rest);
  if (m && BLOCK_TAGS.has(m[1]!.toLowerCase())) return 6;
  if (!interruptsParagraph && HTML_TYPE_7.test(rest)) {
    const name = /^<\/?([A-Za-z][A-Za-z0-9-]*)/.exec(rest)?.[1]?.toLowerCase();
    if (name !== "script" && name !== "style" && name !== "pre" && name !== "textarea") return 7;
  }
  return 0;
}

const isSpaceOrTab = (c: string | undefined): boolean => c === " " || c === "\t";

/**
 * Every top-level fenced code block in `doc`, in document order, with the
 * offsets a caller needs to cut it out or hash it.
 */
export function topLevelFences(doc: string): TopLevelFence[] {
  const lines = splitLines(doc);
  const out: TopLevelFence[] = [];
  const stack: Container[] = [];
  let leaf: Leaf = { kind: "none" };

  const closeFence = (f: Extract<Leaf, { kind: "fence" }>, closing: Line | null): void => {
    if (!f.topLevel) return;
    const open = f.line;
    const common = {
      info: f.info,
      start: open.start,
      openTextEnd: open.start + open.text.length,
      contentStart: open.end,
      openEol: open.eol,
    };
    if (closing) {
      out.push({
        ...common,
        contentEnd: closing.start,
        textEnd: closing.start + closing.text.length,
        end: closing.end,
        closed: true,
      });
    } else {
      const last = lines[lines.length - 1]!;
      out.push({
        ...common,
        contentEnd: doc.length,
        textEnd: last.start + last.text.length,
        end: doc.length,
        closed: false,
      });
    }
  };

  for (const line of lines) {
    const text = line.text;
    // Cursor state, as in the CommonMark reference parser.
    let offset = 0;
    let column = 0;
    let nextNonspace = 0;
    let nextNonspaceColumn = 0;
    let indent = 0;
    let blank = false;

    const findNextNonspace = (): void => {
      let i = offset;
      let cols = column;
      while (i < text.length) {
        const c = text[i];
        if (c === " ") {
          i++;
          cols++;
        } else if (c === "\t") {
          i++;
          cols += 4 - (cols % 4);
        } else break;
      }
      blank = i >= text.length;
      nextNonspace = i;
      nextNonspaceColumn = cols;
      indent = cols - column;
    };
    const advanceNextNonspace = (): void => {
      offset = nextNonspace;
      column = nextNonspaceColumn;
    };
    const advanceOffset = (count: number, columns: boolean): void => {
      while (count > 0 && offset < text.length) {
        if (text[offset] === "\t") {
          const toTab = 4 - (column % 4);
          if (columns) {
            const partial = toTab > count;
            const step = partial ? count : toTab;
            column += step;
            if (!partial) offset++;
            count -= step;
          } else {
            column += toTab;
            offset++;
            count--;
          }
        } else {
          offset++;
          column++;
          count--;
        }
      }
    };

    // 1. Match the open containers.
    let matched = 0;
    for (const c of stack) {
      findNextNonspace();
      if (c.kind === "quote") {
        if (indent <= 3 && text[nextNonspace] === ">") {
          advanceNextNonspace();
          advanceOffset(1, false);
          if (isSpaceOrTab(text[offset])) advanceOffset(1, true);
        } else break;
      } else if (blank) {
        if (!c.hasChildren) break;
        advanceNextNonspace();
      } else if (indent >= c.contentIndent) {
        advanceOffset(c.contentIndent, true);
      } else break;
      matched++;
    }
    const allContainersMatched = matched === stack.length;

    // 2. Does the open leaf take this line?
    let leafMatched = false;
    if (allContainersMatched) {
      findNextNonspace();
      switch (leaf.kind) {
        case "paragraph":
          leafMatched = !blank;
          break;
        case "fence": {
          const rest = text.slice(nextNonspace);
          const m = /^(?:`{3,}|~{3,})(?=[ \t]*$)/.exec(rest);
          if (indent <= 3 && rest[0] === leaf.ch && m && m[0].length >= leaf.len) {
            closeFence(leaf, line);
            leaf = { kind: "none" };
            continue;
          }
          leafMatched = true;
          break;
        }
        case "indented":
          leafMatched = indent >= 4 || blank;
          break;
        case "html":
          leafMatched = !(blank && (leaf.type === 6 || leaf.type === 7));
          break;
        case "none":
          break;
      }
    }
    const allClosed = allContainersMatched && (leaf.kind === "none" || leafMatched);
    const inLeafThatTakesLines = leafMatched && (leaf.kind === "fence" || leaf.kind === "indented" || leaf.kind === "html");

    if (inLeafThatTakesLines) {
      if (leaf.kind === "html" && leaf.type <= 5 && HTML_CLOSE[leaf.type]!.test(text.slice(offset))) {
        leaf = { kind: "none" };
      }
      continue;
    }

    // 3. Try to start new blocks.
    let tipIsParagraph = leaf.kind === "paragraph";
    let containerIsParagraph = allContainersMatched && leaf.kind === "paragraph" && leafMatched;
    let started = false;
    let closedUnmatched = false;
    const closeUnmatched = (): void => {
      if (closedUnmatched) return;
      closedUnmatched = true;
      if (matched < stack.length) {
        stack.length = matched;
        if (leaf.kind === "fence") closeFence(leaf, null);
        leaf = { kind: "none" };
      } else if (!leafMatched && leaf.kind !== "none") {
        leaf = { kind: "none" };
      }
    };
    const markChild = (): void => {
      const top = stack[stack.length - 1];
      if (top) top.hasChildren = true;
    };
    let newLeaf: Leaf | null = null;

    for (;;) {
      findNextNonspace();
      const indented = indent >= 4;
      const c = text[nextNonspace];
      const rest = text.slice(nextNonspace);

      if (!indented && c === ">") {
        closeUnmatched();
        advanceNextNonspace();
        advanceOffset(1, false);
        if (isSpaceOrTab(text[offset])) advanceOffset(1, true);
        markChild();
        stack.push({ kind: "quote", contentIndent: 0, hasChildren: false });
        matched = stack.length;
        containerIsParagraph = false;
        tipIsParagraph = false;
        started = true;
        continue;
      }
      if (!indented && /^#{1,6}(?:[ \t]|$)/.test(rest)) {
        closeUnmatched();
        markChild();
        newLeaf = { kind: "none" };
        started = true;
        break;
      }
      if (!indented) {
        const m = /^(`{3,})(?!.*`)|^(~{3,})/.exec(rest);
        if (m) {
          closeUnmatched();
          markChild();
          const run = m[1] ?? m[2]!;
          newLeaf = {
            kind: "fence",
            ch: run[0]!,
            len: run.length,
            topLevel: stack.length === 0,
            info: rest.slice(run.length).trim(),
            line,
          };
          started = true;
          break;
        }
      }
      if (!indented && c === "<") {
        // Type 7 can interrupt neither a paragraph nor a lazy continuation line.
        const type = htmlBlockStart(rest, containerIsParagraph || (!allClosed && tipIsParagraph));
        if (type) {
          closeUnmatched();
          markChild();
          newLeaf = type <= 5 && HTML_CLOSE[type]!.test(rest) ? { kind: "none" } : { kind: "html", type };
          started = true;
          break;
        }
      }
      if (!indented && containerIsParagraph && /^(?:=+|-+)[ \t]*$/.test(rest)) {
        // A setext underline: the paragraph becomes a heading.
        closeUnmatched();
        newLeaf = { kind: "none" };
        started = true;
        break;
      }
      if (!indented && /^(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|(?:-[ \t]*){3,})$/.test(rest)) {
        closeUnmatched();
        markChild();
        newLeaf = { kind: "none" };
        started = true;
        break;
      }
      if (!indented) {
        const m = /^(?:[*+-]|(\d{1,9})[.)])/.exec(rest);
        const after = m ? rest[m[0].length] : undefined;
        if (m && (after === undefined || isSpaceOrTab(after))) {
          const emptyAfter = rest.slice(m[0].length).trim() === "";
          const interruptOk = !containerIsParagraph || (!emptyAfter && (m[1] === undefined || Number(m[1]) === 1));
          if (interruptOk) {
            closeUnmatched();
            const markerOffset = indent;
            advanceNextNonspace();
            advanceOffset(m[0].length, true);
            const spacesStartCol = column;
            const spacesStartOffset = offset;
            do {
              advanceOffset(1, true);
            } while (column - spacesStartCol < 5 && isSpaceOrTab(text[offset]));
            const blankItem = offset >= text.length;
            const spacesAfter = column - spacesStartCol;
            let padding: number;
            if (spacesAfter >= 5 || spacesAfter < 1 || blankItem) {
              padding = m[0].length + 1;
              column = spacesStartCol;
              offset = spacesStartOffset;
              if (isSpaceOrTab(text[offset])) advanceOffset(1, true);
            } else {
              padding = m[0].length + spacesAfter;
            }
            markChild();
            stack.push({ kind: "item", contentIndent: markerOffset + padding, hasChildren: false });
            matched = stack.length;
            containerIsParagraph = false;
            tipIsParagraph = false;
            started = true;
            continue;
          }
        }
      }
      if (indented && !tipIsParagraph && !blank) {
        closeUnmatched();
        markChild();
        newLeaf = { kind: "indented" };
        started = true;
        break;
      }
      break;
    }

    // 4. Lazy continuation, or close what did not match and add the line.
    if (!started && !allClosed && !blank && leaf.kind === "paragraph") continue;
    closeUnmatched();
    if (newLeaf) {
      leaf = newLeaf;
      continue;
    }
    findNextNonspace();
    if (blank) continue;
    if (leaf.kind !== "paragraph") {
      markChild();
      leaf = { kind: "paragraph" };
    }
  }
  if (leaf.kind === "fence") closeFence(leaf, null);
  return out;
}

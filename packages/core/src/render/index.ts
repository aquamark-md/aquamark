// SPDX-License-Identifier: MIT
/**
 * The rendering profile (spec 11). This module validates and classifies: it
 * says what a reader may draw and whether a construct is well formed. It draws
 * nothing.
 */
import type {
  AgentEdit,
  AlertType,
  ChartCheck,
  FenceClass,
  FenceInfo,
  FootnoteReport,
  MathSpan,
  RenderReport,
} from "../types.js";
import { joinSegs, scanBlocks, splitCells, type Block, type Region, type Scan, type Seg } from "./blocks.js";
import { checkChartSource } from "./chart.js";
import { footnoteRefs, inlineMath } from "./inline.js";
import { mend } from "./mend.js";

export { CHART_MESSAGES } from "./chart.js";

const DRAWN: readonly FenceClass[] = ["math", "mermaid", "vega-lite", "wirelith", "mica-recipe"];

/** Caps a chart must stay within (spec 11, 12.5). */
export const CHART_LIMITS = {
  maxSourceBytes: 102400,
  maxRows: 5000,
  maxSequence: 5000,
  maxSizePx: 2000,
} as const;

/** How a reader treats a fence with this info string. Only exact names are drawn. */
export function classifyFence(info: string): FenceClass {
  const exact = info.trim();
  return (DRAWN as readonly string[]).includes(exact) ? (exact as FenceClass) : "code";
}

/**
 * One entry per block quote, in document order, nested quotes included: the
 * alert type when the quote's first line is exactly `[!NOTE]`, `[!TIP]`,
 * `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]` (any case), else null. Quotes
 * inside code are not quotes.
 */
export function alerts(markdown: string): (AlertType | null)[] {
  return scanBlocks(markdown).quotes;
}

/** Footnote references and definitions: order of first reference, undefined and unused labels. */
export function footnotes(markdown: string): FootnoteReport {
  return footnotesOf(scanBlocks(markdown));
}

/**
 * Checkbox cells per table (spec 11): a cell that starts with `[ ]`, `[x]` or
 * `[X]` followed by the end of the cell, a space or a tab is `false` or
 * `true`; every other cell is null. Header rows count. One entry per table.
 */
export function tableTasks(markdown: string): (boolean | null)[][][] {
  return tableTasksOf(scanBlocks(markdown));
}

/**
 * Math spans (spec 11): `$...$` inline, `$$` display blocks and `math`
 * fences, following the rules that keep prices, escaped dollars, code, link
 * destinations, autolinks and raw HTML from becoming math.
 *
 * Spans come in document order. Offsets are UTF-16 indexes into `markdown`:
 *
 * - `start` and `end` cover the delimiters: `$...$`, `$$...$$`, or a `math`
 *   fence from its first fence character to just past its closing fence (to
 *   the end of its last line when it is never closed).
 * - Inline: `contentStart` and `contentEnd` sit just inside the dollars, so
 *   `markdown.slice(contentStart, contentEnd) === tex` unless the span crosses
 *   a line inside a block quote or list item, where `tex` drops the prefixes.
 * - Display (`$$` or fence): `contentStart` is just past the opening `$$`, or
 *   at the end of the fence's opening line (before its line break), and
 *   `contentEnd` is just past the last character of the content that is not
 *   white space. The range may therefore begin with a line break and hold
 *   container prefixes; `tex` is the content with prefixes removed and white
 *   space trimmed at both ends.
 *
 * Inline rules: an opener is a single `$`, not escaped and not part of a `$$`
 * run, followed by a character that is not white space. Its closer is the
 * next single `$` not preceded by white space and not followed by a digit.
 * The search for a closer skips escapes and the format's comment markers and
 * stops at a code span, raw HTML, an autolink or a link destination. Inline
 * math never crosses a paragraph or a table cell.
 *
 * Display rules: a line starting with `$$` (at most three spaces in) opens a
 * display block that ends at the first line ending in an unescaped `$$`; a
 * blank line or the end of its container first means there is no display. It
 * interrupts a paragraph only as a whole `$$` line or a complete `$$...$$`
 * line. Empty content is not math. A fence is math only when its info string
 * is exactly `math`.
 */
export function mathSpans(markdown: string): MathSpan[] {
  return mathOf(scanBlocks(markdown));
}

/**
 * Check a `vega-lite` fence's source against the chart policy: size, JSON,
 * a single object, no URL anywhere, no `href` channel, no image mark, no bound
 * input, a size cap, a sequence cap and a row cap. The first violation found,
 * depth-first in key order, wins.
 */
export function checkChart(source: string): ChartCheck {
  return checkChartSource(source);
}

/**
 * Mend table breaks in an agent's edit: where a table the agent wrote, or a
 * table the agent wrote directly under, runs into a following paragraph line
 * that would be read as a lazy table row or continuation, insert one blank
 * line. Lines the user already had under a table are left alone. Returns the
 * whole new document and the number of tables in it.
 */
export function mendTableBreaks(edit: AgentEdit): { text: string; tables: number } {
  return mend(edit);
}

/** True for a line holding only `\pagebreak` (spec 11). */
export function isPageBreak(line: string): boolean {
  return line.trim() === "\\pagebreak";
}

/** Classify everything in a document that the rendering profile names. */
export function profile(markdown: string): RenderReport {
  const scan = scanBlocks(markdown);
  const fences: FenceInfo[] = [];
  const pageBreaks: number[] = [];
  for (const block of scan.blocks) {
    if (block.kind === "fence") {
      const cls = classifyFence(block.info);
      const info: FenceInfo = { line: block.lineNo, info: block.info, class: cls };
      if (cls === "vega-lite") info.chart = checkChart(block.lines.map((l) => l.text).join("\n"));
      fences.push(info);
    } else if (block.kind === "para") {
      for (const l of block.lines) if (isPageBreak(l.text)) pageBreaks.push(l.lineNo);
    }
  }
  return {
    fences,
    alerts: scan.quotes,
    footnotes: footnotesOf(scan),
    math: mathOf(scan),
    pageBreaks,
    tableTasks: tableTasksOf(scan),
  };
}

// ---------------------------------------------------------------------------
// Helpers over one scan
// ---------------------------------------------------------------------------

/** Each piece of inline text in a block, as a region mapping back to the source. */
function regionsOf(block: Block): Region[] {
  switch (block.kind) {
    case "para":
      return [joinSegs(block.lines)];
    case "heading":
      return [joinSegs([block.content])];
    case "table":
      return [block.header, ...block.rows].flatMap((row) => splitCells(row).map((cell) => joinSegs([cell])));
    default:
      return [];
  }
}

function trimmedRegion(segs: readonly Seg[]): { region: Region; from: number; to: number } {
  const region = joinSegs(segs);
  const t = region.text;
  let from = 0;
  let to = t.length;
  while (from < to && /\s/.test(t[from]!)) from++;
  while (to > from && /\s/.test(t[to - 1]!)) to--;
  return { region, from, to };
}

function mathOf(scan: Scan): MathSpan[] {
  const spans: MathSpan[] = [];
  for (const block of scan.blocks) {
    if (block.kind === "display") spans.push(block.span);
    else if (block.kind === "fence") {
      if (classifyFence(block.info) !== "math") continue;
      const { region, from, to } = trimmedRegion(block.lines);
      if (from === to) continue;
      spans.push({
        kind: "display",
        tex: region.text.slice(from, to),
        start: block.markerStart,
        end: block.closeEnd ?? block.lastEnd,
        contentStart: block.openEnd,
        contentEnd: region.map[to - 1]! + 1,
      });
    } else for (const region of regionsOf(block)) spans.push(...inlineMath(region));
  }
  return spans;
}

function footnotesOf(scan: Scan): FootnoteReport {
  const defined: string[] = [];
  const definedSet = new Set<string>();
  const refs: string[] = [];
  const onDefinition = (label: string): void => {
    if (!definedSet.has(label)) {
      definedSet.add(label);
      defined.push(label);
    }
  };
  for (const block of scan.blocks) {
    if (block.kind === "para") {
      const starts = new Set<number>();
      let at = 0;
      for (const l of block.lines) {
        starts.add(at);
        at += l.text.length + 1;
      }
      refs.push(...footnoteRefs(joinSegs(block.lines), starts, onDefinition));
    } else for (const region of regionsOf(block)) refs.push(...footnoteRefs(region, null, onDefinition));
  }
  const order: string[] = [];
  const undefinedLabels: string[] = [];
  const seen = new Set<string>();
  for (const label of refs) {
    if (seen.has(label)) continue;
    seen.add(label);
    (definedSet.has(label) ? order : undefinedLabels).push(label);
  }
  return { order, undefined: undefinedLabels, unused: defined.filter((label) => !seen.has(label)) };
}

const BOX = /^\[([ xX])\](?:$|[ \t])/;

function tableTasksOf(scan: Scan): (boolean | null)[][][] {
  const tables: (boolean | null)[][][] = [];
  for (const block of scan.blocks) {
    if (block.kind !== "table") continue;
    const width = splitCells(block.header).length;
    tables.push(
      [block.header, ...block.rows].map((row) => {
        const cells = splitCells(row);
        const out: (boolean | null)[] = [];
        for (let k = 0; k < width; k++) {
          const m = BOX.exec(cells[k]?.text ?? "");
          out.push(m ? m[1] !== " " : null);
        }
        return out;
      }),
    );
  }
  return tables;
}

// SPDX-License-Identifier: MIT
/**
 * The rendering profile (spec 11). This module validates and classifies: it
 * says what a reader may draw and whether a construct is well formed. It draws
 * nothing.
 */
import {
  NotImplementedError,
  type AgentEdit,
  type AlertType,
  type ChartCheck,
  type FenceClass,
  type FootnoteReport,
  type MathSpan,
  type RenderReport,
} from "../types.js";

/** Caps a chart must stay within (spec 11, 12.5). */
export const CHART_LIMITS = {
  maxSourceBytes: 102400,
  maxRows: 5000,
  maxSequence: 5000,
  maxSizePx: 2000,
} as const;

/** How a reader treats a fence with this info string. Only exact names are drawn. */
export function classifyFence(info: string): FenceClass {
  void info;
  throw new NotImplementedError("classifyFence");
}

/**
 * One entry per block quote, in document order, nested quotes included: the
 * alert type when the quote's first line is exactly `[!NOTE]`, `[!TIP]`,
 * `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]` (any case), else null. Quotes
 * inside code are not quotes.
 */
export function alerts(markdown: string): (AlertType | null)[] {
  void markdown;
  throw new NotImplementedError("alerts");
}

/** Footnote references and definitions: order of first reference, undefined and unused labels. */
export function footnotes(markdown: string): FootnoteReport {
  void markdown;
  throw new NotImplementedError("footnotes");
}

/**
 * Checkbox cells per table (spec 11): a cell that starts with `[ ]`, `[x]` or
 * `[X]` followed by the end of the cell, a space or a tab is `false` or
 * `true`; every other cell is null. Header rows count. One entry per table.
 */
export function tableTasks(markdown: string): (boolean | null)[][][] {
  void markdown;
  throw new NotImplementedError("tableTasks");
}

/**
 * Math spans (spec 11): `$...$` inline, `$$` display blocks and `math`
 * fences, following the rules that keep prices, escaped dollars, code, link
 * destinations, autolinks and raw HTML from becoming math.
 */
export function mathSpans(markdown: string): MathSpan[] {
  void markdown;
  throw new NotImplementedError("mathSpans");
}

/**
 * Check a `vega-lite` fence's source against the chart policy: size, JSON,
 * a single object, no URL anywhere, no `href` channel, no image mark, no bound
 * input, a size cap, a sequence cap and a row cap. The first violation found,
 * depth-first in key order, wins.
 */
export function checkChart(source: string): ChartCheck {
  void source;
  throw new NotImplementedError("checkChart");
}

/**
 * Mend table breaks in an agent's edit: where a table the agent wrote, or a
 * table the agent wrote directly under, runs into a following paragraph line
 * that would be read as a lazy table row or continuation, insert one blank
 * line. Lines the user already had under a table are left alone. Returns the
 * whole new document and the number of tables in it.
 */
export function mendTableBreaks(edit: AgentEdit): { text: string; tables: number } {
  void edit;
  throw new NotImplementedError("mendTableBreaks");
}

/** True for a line holding only `\pagebreak` (spec 11). */
export function isPageBreak(line: string): boolean {
  void line;
  throw new NotImplementedError("isPageBreak");
}

/** Classify everything in a document that the rendering profile names. */
export function profile(markdown: string): RenderReport {
  void markdown;
  throw new NotImplementedError("profile");
}

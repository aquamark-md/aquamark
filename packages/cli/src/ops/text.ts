// SPDX-License-Identifier: MIT
/** Small text helpers: finding a quote, line numbers, the heading above a place. */
import { AquaMarkError, markers, type Range } from "@aquamark/core";
import { UsageError } from "./workspace.js";

/** Anything spelled like a marker, recognised or not, with its guard (spec 4.6). */
const MARKER_TEXT = /(?:&#8288;|\u2060)?<!--\/?mica:(?:c|s\+|s-|s):[A-Za-z0-9_-]{6,32}-->/g;

/**
 * The range of the `occurrence`-th appearance (from 1) of `quote` in `doc`,
 * as raw document text. An appearance that starts or ends inside a marker's
 * own characters, its guard included, is not counted: markers are not
 * document text.
 *
 * Throws `quote_not_found` when the quote does not appear and
 * `occurrence_not_found` when it appears fewer times than asked.
 */
export function findQuote(doc: string, quote: string, occurrence = 1): Range {
  if (typeof quote !== "string" || quote === "") throw new UsageError("usage", "the quote is empty");
  if (!Number.isInteger(occurrence) || occurrence < 1) throw new UsageError("usage", "the occurrence must be a whole number from 1");
  const inMarker: Range[] = [...doc.matchAll(MARKER_TEXT)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  const cuts = (p: number): boolean => inMarker.some((m) => m.start < p && p < m.end);
  let seen = 0;
  for (let at = doc.indexOf(quote); at >= 0; at = doc.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    if (cuts(at) || cuts(end)) continue;
    seen++;
    if (seen === occurrence) return { start: at, end };
  }
  if (seen === 0) throw new AquaMarkError("quote_not_found", "the quote does not appear in the document");
  throw new AquaMarkError("occurrence_not_found", `the quote appears ${seen} time${seen === 1 ? "" : "s"}, fewer than asked`);
}

/** The 1-based line that holds `offset`. */
export function lineOf(doc: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, doc.length);
  for (let i = 0; i < end; i++) if (doc.charCodeAt(i) === 10) line++;
  return line;
}

/** Cut `s` to at most `max` Unicode code points. */
export function clip(s: string, max: number): string {
  const points = [...s];
  return points.length <= max ? s : points.slice(0, max).join("");
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;

/**
 * The text of the nearest heading above `offset`, with markers removed and
 * trimmed, or `""` when there is none. ATX and setext headings count;
 * headings inside fenced code blocks do not.
 */
export function headingAt(doc: string, offset: number): string {
  const lines = doc.slice(0, offset).split("\n");
  // The line `offset` is on counts only up to `offset`, so a heading starts above it.
  lines.pop();
  let fence: { char: string; len: number } | null = null;
  let heading = "";
  let prev: string | null = null;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (fence) {
      const m = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
      if (m && m[1]![0] === fence.char && m[1]!.length >= fence.len) fence = null;
      prev = null;
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open && !(open[1]![0] === "`" && open[2]!.includes("`"))) {
      fence = { char: open[1]![0]!, len: open[1]!.length };
      prev = null;
      continue;
    }
    const atx = ATX.exec(line);
    if (atx) {
      heading = atx[2] ?? "";
      prev = null;
      continue;
    }
    if (prev !== null && SETEXT.test(line)) {
      heading = prev;
      prev = null;
      continue;
    }
    prev = line.trim() === "" ? null : line.trim();
  }
  return markers.strip(heading).trim();
}

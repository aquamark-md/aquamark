// SPDX-License-Identifier: MIT
/** Small text helpers: finding a quote, line numbers, the heading above a place. */
import { review, type Range } from "@aquamark/core";
import { UsageError } from "./workspace.js";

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
  return review.findQuote(doc, quote, occurrence);
}

/** The 1-based line that holds `offset`. */
export function lineOf(doc: string, offset: number): number {
  let line = 1;
  const end = Math.min(offset, doc.length);
  for (let i = 0; i < end; i++) if (doc.charCodeAt(i) === 10) line++;
  return line;
}

/** Cut `s` to at most `max` Unicode code points. */
export const clip: (s: string, max: number) => string = review.clip;

/**
 * The text of the nearest heading above `offset`, with markers removed and
 * trimmed, or `""` when there is none.
 */
export const headingAt: (doc: string, offset: number) => string = review.headingAt;

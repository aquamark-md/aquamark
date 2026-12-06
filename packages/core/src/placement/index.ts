// SPDX-License-Identifier: MIT
/**
 * Placement (spec 5): where a Writer may put markers so the document renders
 * the same without them.
 *
 * The range functions are pure and never refuse: they return the range a
 * marker pair would enclose. The write functions apply the range rules, insert
 * markers and throw a `PlacementError` when no placement satisfies spec 5.
 */
import { AquaMarkError, NotImplementedError, type PlacedEdit, type PlacementRefusal, type Range } from "../types.js";

/** Thrown when a Writer cannot place a marker under spec 5. */
export class PlacementError extends AquaMarkError {
  readonly reason: PlacementRefusal;
  constructor(reason: PlacementRefusal, message: string) {
    super(reason, message);
    this.name = "PlacementError";
    this.reason = reason;
  }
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
 */
export function anchorRange(doc: string, range: Range): Range {
  void doc;
  void range;
  throw new NotImplementedError("anchorRange");
}

/**
 * Widen a selection for a suggestion so it never cuts a token (spec 5.5): a
 * link, image, wiki link, autolink, bare URL, inline code span or HTML
 * comment that the range touches is taken whole. A point inside a token
 * widens to the whole token; a point at a token's first character stays a
 * point. Markers are not tokens.
 */
export function suggestionRange(doc: string, range: Range): Range {
  void doc;
  void range;
  throw new NotImplementedError("suggestionRange");
}

/**
 * Wrap a range in a comment anchor pair for `token`, after `anchorRange`.
 * A point becomes a point comment.
 *
 * @throws PlacementError when the anchor cannot be placed under spec 5.
 */
export function addComment(doc: string, range: Range, token: string): PlacedEdit {
  void doc;
  void range;
  void token;
  throw new NotImplementedError("addComment");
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
 *   suggestion (spec 5.6), or another refusal under spec 5.
 */
export function addSuggestion(doc: string, range: Range, replacement: string, token: string): PlacedEdit {
  void doc;
  void range;
  void replacement;
  void token;
  throw new NotImplementedError("addSuggestion");
}

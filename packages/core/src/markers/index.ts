// SPDX-License-Identifier: MIT
/**
 * Markers (spec 4): invisible HTML comments that anchor comment threads and
 * carry suggested changes.
 *
 * ```text
 * <!--mica:c:TOKEN-->  ...  <!--/mica:c:TOKEN-->     a comment anchor
 * <!--mica:s+:TOKEN--> ...  <!--/mica:s:TOKEN-->     a suggested insertion
 * <!--mica:s-:TOKEN--> ...  <!--/mica:s:TOKEN-->     a suggested deletion
 * ```
 *
 * Every function here is pure: it takes document text and returns new text or
 * data, and never touches storage.
 */
import {
  NotImplementedError,
  type MarkerFamily,
  type MarkerKind,
  type MarkerScan,
  type SuggestionShape,
} from "../types.js";

/** A token: `[A-Za-z0-9_-]{6,32}` (spec 4.1). */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{6,32}$/;

/** The alphabet tokens and line ids are drawn from. */
export const TOKEN_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

/** True if `value` is a well-formed token. */
export function isToken(value: string): boolean {
  void value;
  throw new NotImplementedError("isToken");
}

/**
 * Mint a new token of `length` characters (at least 10, at most 32) chosen at
 * random from `TOKEN_ALPHABET` (spec 4.1). `random` returns bytes and
 * defaults to the platform's cryptographic generator.
 */
export function mintToken(length?: number, random?: (n: number) => Uint8Array): string {
  void length;
  void random;
  throw new NotImplementedError("mintToken");
}

/** The open marker for `kind` and `token`, for example `<!--mica:s+:abc123XYZ0-->`. */
export function openMarker(kind: MarkerKind, token: string): string {
  void kind;
  void token;
  throw new NotImplementedError("openMarker");
}

/** The close marker for `family` and `token`. Both suggestion kinds close with `s`. */
export function closeMarker(family: MarkerFamily, token: string): string {
  void family;
  void token;
  throw new NotImplementedError("closeMarker");
}

/**
 * Find every marker and pair them (spec 4.2): a close marker pairs with the
 * nearest unpaired open marker of the same family and token. Markers left
 * without a partner are orphans. Any other HTML comment is ignored.
 */
export function scan(text: string): MarkerScan {
  void text;
  throw new NotImplementedError("scan");
}

/** `strip`: every paired marker removed, all text between markers kept. Orphans stay. */
export function strip(text: string): string {
  void text;
  throw new NotImplementedError("strip");
}

/**
 * `shape(token)`: what a suggestion proposes, or null for a comment anchor or
 * a token with no paired suggestion markers.
 */
export function shape(text: string, token: string): SuggestionShape | null {
  void text;
  void token;
  throw new NotImplementedError("shape");
}

/**
 * `accept(token)`: insertion keeps its text, deletion loses its text, a
 * replacement does both; that token's markers are removed. Returns null when
 * there is nothing to accept, including for a comment anchor.
 */
export function accept(text: string, token: string): string | null {
  void text;
  void token;
  throw new NotImplementedError("accept");
}

/** `reject(token)`: the reverse of `accept`. Returns null when there is nothing to reject. */
export function reject(text: string, token: string): string | null {
  void text;
  void token;
  throw new NotImplementedError("reject");
}

/**
 * `remove(token)`: that token's markers removed, their text kept. Returns null
 * when the document holds no marker of that token to remove.
 */
export function remove(text: string, token: string): string | null {
  void text;
  void token;
  throw new NotImplementedError("remove");
}

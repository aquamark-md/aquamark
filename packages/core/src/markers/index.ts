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
 *
 * Which close markers count: a close marker is a marker only when the
 * document holds at least one open marker with the same token, of any
 * spelling (the unsigned `s` included). A close marker for a token that is
 * never opened is ordinary text: it is not reported as an orphan, and `strip`
 * and `remove` keep it. A close marker whose token is opened somewhere, but
 * which finds no open marker of its own family to pair with, is an orphan.
 * This is what the conformance cases record.
 *
 * Guards (spec 4.6): a guard, the entity `&#8288;` or the raw character
 * U+2060, immediately before a marker is part of that marker. Every offset
 * and every removal here takes it with the marker, so it is never part of a
 * segment's inner text.
 */
import {
  AquaMarkError,
  type MarkerFamily,
  type MarkerKind,
  type MarkerScan,
  type MarkerSegment,
  type OrphanMarker,
  type SuggestionShape,
} from "../types.js";

/** A token: `[A-Za-z0-9_-]{6,32}` (spec 4.1). */
export const TOKEN_PATTERN = /^[A-Za-z0-9_-]{6,32}$/;

/** The alphabet tokens and line ids are drawn from. */
export const TOKEN_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";

/** The length `mintToken` uses when none is given. */
export const DEFAULT_TOKEN_LENGTH = 12;

/** A guard as a Writer writes it: the character reference for U+2060 (spec 4.6). */
export const GUARD = "&#8288;";

/** A guard written as the raw character, which a Reader also accepts. */
export const GUARD_CHAR = "\u2060";

/**
 * Anything spelled like a marker, with its guard if it has one. Group 1 is
 * the guard, group 2 `/` for a close marker, group 3 the kind spelling,
 * group 4 the token.
 */
const MARKER_SHAPE = /(&#8288;|\u2060)?<!--(\/?)mica:(c|s\+|s-|s):([A-Za-z0-9_-]{6,32})-->/g;

/** True if `value` is a well-formed token. */
export function isToken(value: string): boolean {
  return typeof value === "string" && TOKEN_PATTERN.test(value);
}

function defaultRandom(n: number): Uint8Array {
  const bytes = new Uint8Array(n);
  globalThis.crypto.getRandomValues(bytes);
  return bytes;
}

/**
 * Mint a new token of `length` characters (at least 10, at most 32) chosen at
 * random from `TOKEN_ALPHABET` (spec 4.1). `random` returns bytes and
 * defaults to the platform's cryptographic generator.
 */
export function mintToken(length: number = DEFAULT_TOKEN_LENGTH, random: (n: number) => Uint8Array = defaultRandom): string {
  if (!Number.isInteger(length) || length < 10 || length > 32) {
    throw new AquaMarkError("bad_token_length", "a minted token must have 10 to 32 characters");
  }
  const bytes = random(length);
  if (bytes.length < length) {
    throw new AquaMarkError("bad_random", "the random source returned too few bytes");
  }
  let out = "";
  // The alphabet has 64 characters, so the low six bits of a byte are uniform.
  for (let i = 0; i < length; i++) out += TOKEN_ALPHABET[(bytes[i] ?? 0) & 63];
  return out;
}

function checkToken(token: string): void {
  if (!isToken(token)) throw new AquaMarkError("invalid_token", "not a well-formed token");
}

/** The open marker for `kind` and `token`, for example `<!--mica:s+:abc123XYZ0-->`. */
export function openMarker(kind: MarkerKind, token: string): string {
  checkToken(token);
  if (kind !== "c" && kind !== "s+" && kind !== "s-") {
    throw new AquaMarkError("invalid_kind", "not a marker kind");
  }
  return `<!--mica:${kind}:${token}-->`;
}

/** The close marker for `family` and `token`. Both suggestion kinds close with `s`. */
export function closeMarker(family: MarkerFamily, token: string): string {
  checkToken(token);
  if (family !== "c" && family !== "s") {
    throw new AquaMarkError("invalid_family", "not a marker family");
  }
  return `<!--/mica:${family}:${token}-->`;
}

/** True if `text` holds anything spelled like a marker, recognised or not. */
export function hasMarkerShape(text: string): boolean {
  MARKER_SHAPE.lastIndex = 0;
  const found = MARKER_SHAPE.test(text);
  MARKER_SHAPE.lastIndex = 0;
  return found;
}

/** One recognised marker in a document. */
export interface MarkerHit {
  /** True for a close marker. */
  close: boolean;
  /** The spelling after `mica:`: `c`, `s+`, `s-` or `s`. */
  spelling: "c" | "s+" | "s-" | "s";
  token: string;
  /** Where the marker starts, its guard included. */
  start: number;
  end: number;
  /** The length of its guard: 0 for none, 1 for the raw character, 7 for the entity. */
  guard: number;
  /** The index of the partner in the list `markerHits` returns, or -1 for an orphan. */
  partner: number;
}

/**
 * Every recognised marker in document order, each with the index of its
 * partner. This is the raw form of `scan`.
 */
export function markerHits(text: string): MarkerHit[] {
  const raw: MarkerHit[] = [];
  const opened = new Set<string>();
  for (const m of text.matchAll(MARKER_SHAPE)) {
    const guard = m[1]?.length ?? 0;
    const close = m[2] === "/";
    const spelling = m[3] as MarkerHit["spelling"];
    // Only `c` and `s` are close spellings; `<!--/mica:s+:...-->` is not a marker.
    if (close && spelling !== "c" && spelling !== "s") continue;
    const token = m[4] as string;
    if (!close) opened.add(token);
    raw.push({ close, spelling, token, start: m.index, end: m.index + m[0].length, guard, partner: -1 });
  }
  const hits = raw.filter((h) => !h.close || opened.has(h.token));
  const stacks = new Map<string, number[]>();
  hits.forEach((h, i) => {
    if (!h.close) {
      // An open marker spelled `s` with no sign never pairs (spec 4.2).
      if (h.spelling === "s") return;
      const key = `${h.spelling === "c" ? "c" : "s"}:${h.token}`;
      let stack = stacks.get(key);
      if (!stack) stacks.set(key, (stack = []));
      stack.push(i);
      return;
    }
    const open = stacks.get(`${h.spelling}:${h.token}`)?.pop();
    if (open === undefined) return;
    h.partner = open;
    (hits[open] as MarkerHit).partner = i;
  });
  return hits;
}

/**
 * Find every marker and pair them (spec 4.2): a close marker pairs with the
 * nearest unpaired open marker of the same family and token. Markers left
 * without a partner are orphans. Any other HTML comment is ignored.
 */
export function scan(text: string): MarkerScan {
  const hits = markerHits(text);
  const segments: MarkerSegment[] = [];
  const orphans: OrphanMarker[] = [];
  for (const h of hits) {
    if (h.partner < 0) {
      orphans.push({ token: h.token, start: h.start, end: h.end, marker: text.slice(h.start, h.end) });
      continue;
    }
    if (h.close) continue;
    const close = hits[h.partner] as MarkerHit;
    segments.push({
      token: h.token,
      kind: h.spelling as MarkerKind,
      start: h.start,
      end: close.end,
      innerStart: h.end,
      innerEnd: close.start,
      inner: text.slice(h.end, close.start),
    });
  }
  const tokens: string[] = [];
  for (const s of segments) if (!tokens.includes(s.token)) tokens.push(s.token);
  return { segments, orphans, tokens };
}

interface Cut {
  start: number;
  end: number;
}

/** Remove the half-open ranges `cuts` from `text`. They must not overlap. */
function cut(text: string, cuts: Cut[]): string {
  const sorted = [...cuts].sort((a, b) => a.start - b.start);
  let out = "";
  let at = 0;
  for (const c of sorted) {
    out += text.slice(at, c.start);
    at = c.end;
  }
  return out + text.slice(at);
}

/**
 * `strip`: every marker removed, all text between markers kept. As the
 * conformance cases record, orphans are removed too; a close marker whose
 * token is never opened is not a marker and stays (see the module comment).
 */
export function strip(text: string): string {
  return cut(text, markerHits(text));
}

interface TokenSuggestion {
  shape: SuggestionShape;
  /** The `s-` segment, if any. */
  del: MarkerSegment | null;
  /** The `s+` segment, if any. */
  ins: MarkerSegment | null;
}

function suggestionOf(text: string, token: string): TokenSuggestion | null {
  const segs = scan(text).segments.filter((s) => s.token === token);
  if (segs.length === 1) {
    const s = segs[0] as MarkerSegment;
    if (s.kind === "s+") return { shape: { kind: "insert", deleted: "", inserted: s.inner }, del: null, ins: s };
    if (s.kind === "s-") return { shape: { kind: "delete", deleted: s.inner, inserted: "" }, del: s, ins: null };
    return null;
  }
  if (segs.length === 2) {
    const [d, i] = segs as [MarkerSegment, MarkerSegment];
    if (d.kind === "s-" && i.kind === "s+" && d.end === i.start) {
      return { shape: { kind: "replace", deleted: d.inner, inserted: i.inner }, del: d, ins: i };
    }
  }
  // A comment anchor, no pair at all, or pairs in none of the shapes of spec 4.3.
  return null;
}

/**
 * `shape(token)`: what a suggestion proposes, or null for a comment anchor or
 * a token with no paired suggestion markers. Pairs in none of the shapes of
 * spec 4.3 (for example two insertions with one token) also give null.
 */
export function shape(text: string, token: string): SuggestionShape | null {
  return suggestionOf(text, token)?.shape ?? null;
}

/** Keep a segment's inner text: cut its two markers. */
function unwrap(s: MarkerSegment): Cut[] {
  return [
    { start: s.start, end: s.innerStart },
    { start: s.innerEnd, end: s.end },
  ];
}

/** Drop a segment and everything in it. */
function drop(s: MarkerSegment): Cut[] {
  return [{ start: s.start, end: s.end }];
}

function decide(text: string, token: string, keep: "ins" | "del"): string | null {
  const sug = suggestionOf(text, token);
  if (!sug) return null;
  const cuts: Cut[] = [];
  if (sug.del) cuts.push(...(keep === "del" ? unwrap(sug.del) : drop(sug.del)));
  if (sug.ins) cuts.push(...(keep === "ins" ? unwrap(sug.ins) : drop(sug.ins)));
  return cut(text, cuts);
}

/**
 * `accept(token)`: insertion keeps its text, deletion loses its text, a
 * replacement does both; that token's markers are removed. Returns null when
 * there is nothing to accept, including for a comment anchor.
 */
export function accept(text: string, token: string): string | null {
  return decide(text, token, "ins");
}

/** `reject(token)`: the reverse of `accept`. Returns null when there is nothing to reject. */
export function reject(text: string, token: string): string | null {
  return decide(text, token, "del");
}

/**
 * `remove(token)`: that token's markers removed, their text kept. Orphans of
 * that token go too. Returns null when the document holds no marker of that
 * token to remove.
 */
export function remove(text: string, token: string): string | null {
  const mine = markerHits(text).filter((h) => h.token === token);
  if (mine.length === 0) return null;
  return cut(text, mine);
}

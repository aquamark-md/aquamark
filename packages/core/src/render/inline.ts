// SPDX-License-Identifier: MIT
/**
 * Inline scanning for the rendering profile: the constructs that hide text
 * from math and footnote detection (escapes, code spans, autolinks, raw HTML,
 * link destinations), inline `$...$` math, and footnote references.
 */
import type { MathSpan } from "../types.js";
import type { Region } from "./blocks.js";

const ASCII_PUNCT = /[!-/:-@[-`{-~]/;

function isSpace(ch: string | undefined): boolean {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r";
}

function isDigit(ch: string | undefined): boolean {
  return ch !== undefined && ch >= "0" && ch <= "9";
}

/** Length of the run of `ch` starting at `i`. */
function runAt(text: string, i: number, ch: string): number {
  let k = i;
  while (text[k] === ch) k++;
  return k - i;
}

/** End of the code span opening at `i`, or -1 when the backtick run has no closer. */
function codeSpanEnd(text: string, i: number): number {
  const n = runAt(text, i, "`");
  let k = i + n;
  while (k < text.length) {
    const next = text.indexOf("`", k);
    if (next < 0) return -1;
    const m = runAt(text, next, "`");
    if (m === n) return next + m;
    k = next + m;
  }
  return -1;
}

const ATTR = `(?:\\s+[A-Za-z_:][A-Za-z0-9_.:-]*(?:\\s*=\\s*(?:[^\\s"'=<>\`]+|'[^']*'|"[^"]*"))?)`;
const OPEN_TAG = new RegExp(`<[A-Za-z][A-Za-z0-9-]*${ATTR}*\\s*/?>`, "y");
const CLOSE_TAG = /<\/[A-Za-z][A-Za-z0-9-]*\s*>/y;
const AUTOLINK = /<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*>/y;
const EMAIL = /<[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*>/y;

function stickyEnd(re: RegExp, text: string, i: number): number {
  re.lastIndex = i;
  return re.test(text) ? re.lastIndex : -1;
}

/** A construct opening with `<` at `i`: its end, and whether it is one of the format's comment markers. */
export function angleAt(text: string, i: number): { end: number; marker: boolean } | null {
  if (text.startsWith("<!--", i)) {
    if (text.startsWith("<!-->", i)) return { end: i + 5, marker: false };
    if (text.startsWith("<!--->", i)) return { end: i + 6, marker: false };
    const close = text.indexOf("-->", i + 4);
    if (close < 0) return null;
    const marker = text.startsWith("<!--mica:", i) || text.startsWith("<!--/mica:", i);
    return { end: close + 3, marker };
  }
  if (text.startsWith("<![CDATA[", i)) {
    const close = text.indexOf("]]>", i + 9);
    return close < 0 ? null : { end: close + 3, marker: false };
  }
  if (text.startsWith("<?", i)) {
    const close = text.indexOf("?>", i + 2);
    return close < 0 ? null : { end: close + 2, marker: false };
  }
  if (text.startsWith("<!", i) && /[A-Za-z]/.test(text[i + 2] ?? "")) {
    const close = text.indexOf(">", i + 2);
    return close < 0 ? null : { end: close + 1, marker: false };
  }
  for (const re of [AUTOLINK, EMAIL, OPEN_TAG, CLOSE_TAG]) {
    const end = stickyEnd(re, text, i);
    if (end >= 0) return { end, marker: false };
  }
  return null;
}

/** End of a link destination when `](` opens one at `i`, else -1. */
export function destinationAt(text: string, i: number): number {
  if (text[i] !== "]" || text[i + 1] !== "(") return -1;
  let depth = 1;
  for (let k = i + 2; k < text.length; k++) {
    const ch = text[k];
    if (ch === "\\") k++;
    else if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return k + 1;
    } else if (ch === "\n" && text[k + 1] === "\n") return -1;
  }
  return -1;
}

/**
 * The construct at `i` that hides its text: an escape, a code span, raw HTML
 * or an autolink, or a link destination. Returns its end, or -1.
 */
export function hiddenAt(text: string, i: number): number {
  const ch = text[i];
  if (ch === "\\") return ASCII_PUNCT.test(text[i + 1] ?? "") ? i + 2 : -1;
  if (ch === "`") {
    const end = codeSpanEnd(text, i);
    return end < 0 ? i + runAt(text, i, "`") : end;
  }
  if (ch === "<") return angleAt(text, i)?.end ?? -1;
  if (ch === "]") return destinationAt(text, i);
  return -1;
}

/**
 * Find where the inline math opened by the `$` at `open` closes. The search
 * skips escapes and the format's comment markers, and stops at a code span,
 * raw HTML, an autolink or a link destination. On failure, `stop` is where the
 * search ended: no opener before it can close either, since whether a `$` is
 * a closer does not depend on its opener.
 */
function closerFor(text: string, open: number): { close: number; stop: number } {
  for (let j = open + 1; j < text.length; j++) {
    const ch = text[j];
    if (ch === "\\") {
      if (ASCII_PUNCT.test(text[j + 1] ?? "")) j++;
      continue;
    }
    if (ch === "`") {
      if (codeSpanEnd(text, j) >= 0) return { close: -1, stop: j };
      j += runAt(text, j, "`") - 1;
      continue;
    }
    if (ch === "<") {
      const a = angleAt(text, j);
      if (!a) continue;
      if (!a.marker) return { close: -1, stop: j };
      j = a.end - 1;
      continue;
    }
    if (ch === "]" && destinationAt(text, j) >= 0) return { close: -1, stop: j };
    if (ch === "$") {
      const n = runAt(text, j, "$");
      if (n > 1) {
        j += n - 1;
        continue;
      }
      if (isSpace(text[j - 1]) || isDigit(text[j + 1])) continue;
      return { close: j, stop: j };
    }
  }
  return { close: -1, stop: text.length };
}

/**
 * Inline math in one region of inline text. An opener is a single `$` (not
 * part of a `$$` run, not escaped) followed by a character that is not white
 * space. A closer is a single `$` not preceded by white space and not followed
 * by a digit. Offsets map back to the source through the region.
 */
export function inlineMath(region: Region): MathSpan[] {
  const { text, map } = region;
  const spans: MathSpan[] = [];
  let failedUntil = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "$") {
      const n = runAt(text, i, "$");
      if (n > 1) {
        i += n - 1;
        continue;
      }
      const next = text[i + 1];
      if (next === undefined || isSpace(next) || i < failedUntil) continue;
      const { close: j, stop } = closerFor(text, i);
      if (j < 0) {
        failedUntil = stop;
        continue;
      }
      spans.push({
        kind: "inline",
        tex: text.slice(i + 1, j),
        start: map[i]!,
        end: map[j]! + 1,
        contentStart: map[i + 1]!,
        contentEnd: map[j - 1]! + 1,
      });
      i = j;
      continue;
    }
    const end = hiddenAt(text, i);
    if (end > i) i = end - 1;
  }
  return spans;
}

const FOOTNOTE_REF = /\[\^([^\]\s]+)\]/y;
const FOOTNOTE_DEF = /\[\^([^\]\s]+)\]:/y;

/**
 * Footnote references in one region, in order. When `lineStarts` is given,
 * a definition label at the start of one of those lines is a definition, not
 * a reference, and is reported through `onDefinition`.
 */
export function footnoteRefs(
  region: Region,
  lineStarts: ReadonlySet<number> | null,
  onDefinition: (label: string) => void,
): string[] {
  const { text } = region;
  const refs: string[] = [];
  for (let i = 0; i < text.length; i++) {
    if (lineStarts?.has(i)) {
      FOOTNOTE_DEF.lastIndex = i;
      const def = FOOTNOTE_DEF.exec(text);
      if (def) {
        onDefinition(def[1]!);
        i = FOOTNOTE_DEF.lastIndex - 1;
        continue;
      }
    }
    if (text[i] === "[") {
      FOOTNOTE_REF.lastIndex = i;
      const ref = FOOTNOTE_REF.exec(text);
      if (ref) {
        refs.push(ref[1]!);
        i = FOOTNOTE_REF.lastIndex - 1;
      }
      continue;
    }
    const end = hiddenAt(text, i);
    if (end > i) i = end - 1;
  }
  return refs;
}

// SPDX-License-Identifier: MIT
/**
 * Inline helpers: code spans, inline link syntax, and the rendered text of a
 * heading's inline content (what a reader shows, before it is slugged).
 */

const ASCII_PUNCT = /[!-/:-@[-`{-~]/;
const PUNCT = /[\p{P}\p{S}]/u;
const SPACE = /\s/u;

/** True for a character CommonMark lets a backslash escape. */
export function isEscapable(ch: string | undefined): boolean {
  return ch !== undefined && ASCII_PUNCT.test(ch);
}

function runLength(text: string, at: number, ch: string): number {
  let n = 0;
  while (text[at + n] === ch) n++;
  return n;
}

/**
 * The code span that starts at `at` (a backtick), as `[end, content]`, or null
 * when the backtick run has no closing run of the same length before `limit`.
 */
export function codeSpanAt(text: string, at: number, limit = text.length): { end: number; content: string; open: number } | null {
  const open = runLength(text, at, "`");
  let i = at + open;
  while (i < limit) {
    const next = text.indexOf("`", i);
    if (next === -1 || next >= limit) return null;
    const close = runLength(text, next, "`");
    if (close === open) {
      let content = text.slice(at + open, next).replace(/\r?\n/g, " ");
      if (content.length >= 2 && content.startsWith(" ") && content.endsWith(" ") && content.trim() !== "") {
        content = content.slice(1, -1);
      }
      return { end: next + close, content, open };
    }
    i = next + close;
  }
  return null;
}

/** Where the paragraph that holds `at` ends: the next blank line, or `limit`. */
export function paragraphEnd(text: string, at: number, limit = text.length): number {
  const re = /\n[ \t]*(?:\r?\n|$)/g;
  re.lastIndex = at;
  const m = re.exec(text);
  return m && m.index < limit ? m.index : limit;
}

/**
 * The `]` that closes the bracket opened at `at`, or -1. Nested brackets
 * balance; code spans and backslash escapes are skipped.
 */
export function closingBracket(text: string, at: number, limit = text.length): number {
  let depth = 0;
  let i = at;
  while (i < limit) {
    const ch = text[i];
    if (ch === "\\" && isEscapable(text[i + 1])) {
      i += 2;
      continue;
    }
    if (ch === "`") {
      const span = codeSpanAt(text, i, limit);
      if (span) {
        i = span.end;
        continue;
      }
      i += runLength(text, i, "`");
      continue;
    }
    if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

/** An inline link's destination part `(dest "title")`, starting at the `(`. */
export interface Destination {
  /** The destination as written, angle brackets kept. */
  raw: string;
  /** Offset just past the closing `)`. */
  end: number;
}

/** Parse `(destination "title")` starting at `at`, which must be `(`. */
export function destinationAt(text: string, at: number, limit = text.length): Destination | null {
  if (text[at] !== "(") return null;
  let i = at + 1;
  const skipSpace = (): void => {
    let newlines = 0;
    while (i < limit && /[ \t\r\n]/.test(text[i]!)) {
      if (text[i] === "\n" && ++newlines > 1) return;
      i++;
    }
  };
  skipSpace();
  let raw = "";
  if (text[i] === "<") {
    const start = i;
    i++;
    while (i < limit && text[i] !== ">" && text[i] !== "\n" && text[i] !== "<") {
      if (text[i] === "\\" && isEscapable(text[i + 1])) i++;
      i++;
    }
    if (text[i] !== ">") return null;
    i++;
    raw = text.slice(start, i);
  } else {
    const start = i;
    let depth = 0;
    while (i < limit) {
      const ch = text[i]!;
      if (ch === "\\" && isEscapable(text[i + 1])) {
        i += 2;
        continue;
      }
      if (/[\s\x00-\x1f]/.test(ch)) break;
      if (ch === "(") depth++;
      else if (ch === ")") {
        if (depth === 0) break;
        depth--;
      }
      i++;
    }
    if (depth !== 0) return null;
    raw = text.slice(start, i);
  }
  const beforeTitle = i;
  skipSpace();
  if (i > beforeTitle && (text[i] === '"' || text[i] === "'" || text[i] === "(")) {
    const close = text[i] === "(" ? ")" : text[i]!;
    i++;
    while (i < limit && text[i] !== close) {
      if (text[i] === "\\" && isEscapable(text[i + 1])) i++;
      i++;
    }
    if (text[i] !== close) return null;
    i++;
    skipSpace();
  }
  if (text[i] !== ")") return null;
  return { raw, end: i + 1 };
}

/** Remove backslash escapes from a destination or label. */
export function unescape(text: string): string {
  return text.replace(/\\([!-/:-@[-`{-~])/g, "$1");
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  mdash: "—",
  ndash: "–",
  hellip: "…",
};

/** An entity or numeric character reference at `at`, as `[text, length]`. */
function entityAt(text: string, at: number): [string, number] | null {
  const m = /^&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]{1,31}));/.exec(text.slice(at, at + 40));
  if (!m) return null;
  if (m[1] !== undefined || m[2] !== undefined) {
    const code = m[1] !== undefined ? Number(m[1]) : parseInt(m[2]!, 16);
    const ch = code === 0 || code > 0x10ffff ? "�" : String.fromCodePoint(code);
    return [ch, m[0].length];
  }
  const named = NAMED_ENTITIES[m[3]!];
  return named === undefined ? null : [named, m[0].length];
}

interface TextItem {
  type: "text";
  text: string;
}
interface DelimItem {
  type: "delim";
  ch: "*" | "_";
  count: number;
  original: number;
  canOpen: boolean;
  canClose: boolean;
  active: boolean;
}
type Item = TextItem | DelimItem;

function flanking(text: string, start: number, end: number): { left: boolean; right: boolean; prevPunct: boolean; nextPunct: boolean } {
  const prev = start === 0 ? " " : text[start - 1]!;
  const next = end >= text.length ? " " : text[end]!;
  const prevSpace = SPACE.test(prev);
  const nextSpace = SPACE.test(next);
  const prevPunct = PUNCT.test(prev);
  const nextPunct = PUNCT.test(next);
  const left = !nextSpace && (!nextPunct || prevSpace || prevPunct);
  const right = !prevSpace && (!prevPunct || nextSpace || nextPunct);
  return { left, right, prevPunct, nextPunct };
}

/** Match emphasis delimiters as CommonMark does, and render what is left. */
function processEmphasis(items: Item[]): string {
  for (let c = 0; c < items.length; c++) {
    const closer = items[c]!;
    if (closer.type !== "delim" || !closer.canClose || !closer.active) continue;
    while (closer.count > 0) {
      let found = -1;
      for (let o = c - 1; o >= 0; o--) {
        const opener = items[o]!;
        if (opener.type !== "delim" || !opener.active || opener.count === 0 || !opener.canOpen || opener.ch !== closer.ch) continue;
        const odd =
          (opener.canClose || closer.canOpen) &&
          (opener.original + closer.original) % 3 === 0 &&
          !(opener.original % 3 === 0 && closer.original % 3 === 0);
        if (odd) continue;
        found = o;
        break;
      }
      if (found === -1) break;
      const opener = items[found] as DelimItem;
      const use = opener.count >= 2 && closer.count >= 2 ? 2 : 1;
      opener.count -= use;
      closer.count -= use;
      for (let k = found + 1; k < c; k++) {
        const between = items[k]!;
        if (between.type === "delim") between.active = false;
      }
    }
    if (closer.count > 0 && !closer.canOpen) closer.active = false;
  }
  return items.map((item) => (item.type === "text" ? item.text : item.ch.repeat(item.count))).join("");
}

/**
 * The text a reader renders for inline Markdown: code spans verbatim, emphasis
 * markers that pair dropped, links and images reduced to their text, HTML tags
 * and comments (markers included) dropped, escapes and entities resolved.
 */
export function renderInlineText(source: string): string {
  const items: Item[] = [];
  let buf = "";
  const flush = (): void => {
    if (buf) items.push({ type: "text", text: buf });
    buf = "";
  };
  let i = 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === "\\" && isEscapable(source[i + 1])) {
      buf += source[i + 1];
      i += 2;
      continue;
    }
    if (ch === "`") {
      const span = codeSpanAt(source, i);
      if (span) {
        buf += span.content;
        i = span.end;
      } else {
        const n = runLength(source, i, "`");
        buf += source.slice(i, i + n);
        i += n;
      }
      continue;
    }
    if (ch === "<") {
      if (source.startsWith("<!--", i)) {
        const end = source.indexOf("-->", i + 4);
        if (end !== -1) {
          i = end + 3;
          continue;
        }
      }
      const rest = source.slice(i);
      const auto = /^<([A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*)>/.exec(rest) ?? /^<([^\s<>@]+@[^\s<>@]+)>/.exec(rest);
      if (auto) {
        buf += auto[1];
        i += auto[0].length;
        continue;
      }
      const tag = /^<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>/.exec(rest);
      if (tag) {
        i += tag[0].length;
        continue;
      }
      buf += ch;
      i++;
      continue;
    }
    if (ch === "[" || (ch === "!" && source[i + 1] === "[")) {
      const open = ch === "!" ? i + 1 : i;
      const close = closingBracket(source, open);
      if (close !== -1) {
        const dest = destinationAt(source, close + 1);
        if (dest) {
          buf += renderInlineText(source.slice(open + 1, close));
          i = dest.end;
          continue;
        }
      }
      buf += ch;
      i++;
      continue;
    }
    if (ch === "*" || ch === "_") {
      const n = runLength(source, i, ch);
      const f = flanking(source, i, i + n);
      const canOpen = ch === "*" ? f.left : f.left && (!f.right || f.prevPunct);
      const canClose = ch === "*" ? f.right : f.right && (!f.left || f.nextPunct);
      flush();
      items.push({ type: "delim", ch, count: n, original: n, canOpen, canClose, active: true });
      i += n;
      continue;
    }
    if (ch === "&") {
      const entity = entityAt(source, i);
      if (entity) {
        buf += entity[0];
        i += entity[1];
        continue;
      }
    }
    buf += ch;
    i++;
  }
  flush();
  return processEmphasis(items);
}

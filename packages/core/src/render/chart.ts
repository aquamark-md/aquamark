// SPDX-License-Identifier: MIT
/**
 * The chart policy (spec 11, 12.5): a `vega-lite` fence is drawn only when its
 * source is one small JSON object with inline data and nothing that fetches,
 * links out or takes input. This file parses the JSON itself so that it can
 * keep key order and report the line and column of a syntax error the same
 * way on every engine.
 */
import type { ChartCheck, ChartViolation } from "../types.js";

/** Caps a chart must stay within. */
export const CAPS = {
  maxSourceBytes: 102400,
  maxRows: 5000,
  maxSequence: 5000,
  maxSizePx: 2000,
} as const;

/** The messages a reader may show for each violation. */
export const CHART_MESSAGES: Record<ChartViolation, string> = {
  too_large: "Chart: the spec is over 100 KB.",
  invalid_json: "Chart: JSON error at line {line}, column {column}.",
  not_object: "Chart: the spec must be one JSON object.",
  url: "Chart: data must be inline (data.values); a renderer never fetches a url.",
  href_channel: "Chart: href links are not supported.",
  image_mark: "Chart: image marks are not supported.",
  bind: "Chart: bound inputs (params[].bind) are not supported; charts are static.",
  too_wide: "Chart: width and height are capped at 2,000 px.",
  sequence_too_long: "Chart: a sequence generator makes more than 5,000 rows.",
  too_many_rows: "Chart: more than 5,000 rows of inline data.",
};

// ---------------------------------------------------------------------------
// JSON, with key order kept and error positions reported
// ---------------------------------------------------------------------------

export type Json =
  | { t: "obj"; entries: [string, Json][] }
  | { t: "arr"; items: Json[] }
  | { t: "str"; v: string }
  | { t: "num"; v: number }
  | { t: "bool"; v: boolean }
  | { t: "null" };

class JsonSyntaxError {
  constructor(readonly pos: number) {}
}

/** Nesting deeper than this is reported as a JSON error rather than risking the call stack. */
const MAX_DEPTH = 512;

class JsonParser {
  private i = 0;
  private depth = 0;
  constructor(private readonly s: string) {}

  parse(): Json {
    this.ws();
    const v = this.value();
    this.ws();
    if (this.i < this.s.length) this.fail();
    return v;
  }

  private fail(): never {
    throw new JsonSyntaxError(this.i);
  }

  private ws(): void {
    const s = this.s;
    while (this.i < s.length) {
      const c = s[this.i];
      if (c === " " || c === "\t" || c === "\n" || c === "\r") this.i++;
      else break;
    }
  }

  private value(): Json {
    const c = this.s[this.i];
    if (c === "{" || c === "[") {
      if (++this.depth > MAX_DEPTH) this.fail();
      const v = c === "{" ? this.object() : this.array();
      this.depth--;
      return v;
    }
    if (c === '"') return { t: "str", v: this.string() };
    if (c === "-" || (c !== undefined && c >= "0" && c <= "9")) return this.number();
    for (const [word, val] of [
      ["true", { t: "bool", v: true }],
      ["false", { t: "bool", v: false }],
      ["null", { t: "null" }],
    ] as const) {
      if (this.s.startsWith(word, this.i)) {
        this.i += word.length;
        return val;
      }
    }
    return this.fail();
  }

  private object(): Json {
    this.i++;
    const entries: [string, Json][] = [];
    this.ws();
    if (this.s[this.i] === "}") {
      this.i++;
      return { t: "obj", entries };
    }
    for (;;) {
      this.ws();
      if (this.s[this.i] !== '"') this.fail();
      const key = this.string();
      this.ws();
      if (this.s[this.i] !== ":") this.fail();
      this.i++;
      this.ws();
      entries.push([key, this.value()]);
      this.ws();
      const c = this.s[this.i];
      if (c === ",") {
        this.i++;
        continue;
      }
      if (c === "}") {
        this.i++;
        return { t: "obj", entries };
      }
      this.fail();
    }
  }

  private array(): Json {
    this.i++;
    const items: Json[] = [];
    this.ws();
    if (this.s[this.i] === "]") {
      this.i++;
      return { t: "arr", items };
    }
    for (;;) {
      this.ws();
      items.push(this.value());
      this.ws();
      const c = this.s[this.i];
      if (c === ",") {
        this.i++;
        continue;
      }
      if (c === "]") {
        this.i++;
        return { t: "arr", items };
      }
      this.fail();
    }
  }

  private string(): string {
    const s = this.s;
    this.i++;
    let out = "";
    for (;;) {
      const c = s[this.i];
      if (c === undefined) this.fail();
      if (c === '"') {
        this.i++;
        return out;
      }
      if (c === "\\") {
        const e = s[this.i + 1];
        const simple: Record<string, string> = { '"': '"', "\\": "\\", "/": "/", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t" };
        if (e !== undefined && e in simple) {
          out += simple[e];
          this.i += 2;
          continue;
        }
        if (e === "u") {
          const hex = s.slice(this.i + 2, this.i + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
            this.i += 2;
            while (/[0-9a-fA-F]/.test(s[this.i] ?? "")) this.i++;
            this.fail();
          }
          out += String.fromCharCode(parseInt(hex, 16));
          this.i += 6;
          continue;
        }
        this.i++;
        this.fail();
      }
      if (c < " ") this.fail();
      out += c;
      this.i++;
    }
  }

  private number(): Json {
    const re = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
    re.lastIndex = this.i;
    const m = re.exec(this.s);
    if (!m || m[0] === "-") {
      this.i++;
      this.fail();
    }
    // A fraction or exponent with no digits: the error is at the character after the dot or the e.
    const after = this.s[this.i + m[0].length];
    if (after === "." || after === "e" || after === "E") {
      this.i += m[0].length + 1;
      if (this.s[this.i] === "+" || this.s[this.i] === "-") this.i++;
      this.fail();
    }
    this.i += m[0].length;
    return { t: "num", v: Number(m[0]) };
  }
}

/** Parse JSON, or report the 1-based line and column of the first error. */
export function parseJson(source: string): { ok: true; value: Json } | { ok: false; line: number; column: number } {
  try {
    return { ok: true, value: new JsonParser(source).parse() };
  } catch (err) {
    if (!(err instanceof JsonSyntaxError)) throw err;
    let line = 1;
    let lineStart = 0;
    for (let k = 0; k < err.pos && k < source.length; k++) {
      if (source[k] === "\n") {
        line++;
        lineStart = k + 1;
      }
    }
    return { ok: false, line, column: err.pos - lineStart + 1 };
  }
}

// ---------------------------------------------------------------------------
// The policy
// ---------------------------------------------------------------------------

function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        n += 4;
        i++;
      } else n += 3;
    } else n += 3;
  }
  return n;
}

function get(obj: Json, key: string): Json | undefined {
  if (obj.t !== "obj") return undefined;
  for (const [k, v] of obj.entries) if (k === key) return v;
  return undefined;
}

/** Rows in an inline dataset: an array's length, or the lines of inline delimited text after its header. */
function rowsOf(v: Json): number {
  if (v.t === "arr") return v.items.length;
  if (v.t === "str") return Math.max(0, v.v.split(/\r?\n/).filter((l) => l.trim() !== "").length - 1);
  return 0;
}

/** Rows a sequence generator makes; Infinity when it never ends. */
function sequenceRows(v: Json): number {
  const start = get(v, "start");
  const stop = get(v, "stop");
  const stepV = get(v, "step");
  if (start?.t !== "num" || stop?.t !== "num") return 0;
  const step = stepV === undefined ? 1 : stepV.t === "num" ? stepV.v : NaN;
  if (!Number.isFinite(step)) return Infinity;
  if (step === 0) return start.v === stop.v ? 0 : Infinity;
  return Math.max(0, Math.ceil((stop.v - start.v) / step));
}

class Violation {
  constructor(readonly violation: ChartViolation) {}
}

/**
 * Walk the spec depth-first in key order. Each key is checked before its
 * value is entered, so the first violation in that order wins. Inline data
 * (`data.values` and `datasets`) is counted, not entered: rows are data.
 */
function walk(node: Json, parentKey: string | null, inParams: boolean, rows: { n: number }): void {
  if (node.t === "arr") {
    for (const item of node.items) walk(item, parentKey, parentKey === "params", rows);
    return;
  }
  if (node.t !== "obj") return;
  for (const [key, value] of node.entries) {
    if (key === "url") throw new Violation("url");
    if (key === "href" && (parentKey === "encoding" || parentKey === "mark")) throw new Violation("href_channel");
    if (key === "mark") {
      const type = value.t === "str" ? value.v : value.t === "obj" ? get(value, "type") : undefined;
      if (type === "image" || (typeof type === "object" && type.t === "str" && type.v === "image")) {
        throw new Violation("image_mark");
      }
    }
    if (key === "bind" && inParams) throw new Violation("bind");
    if ((key === "width" || key === "height") && value.t === "num" && value.v > CAPS.maxSizePx) {
      throw new Violation("too_wide");
    }
    if (key === "sequence" && parentKey === "data" && value.t === "obj") {
      if (sequenceRows(value) > CAPS.maxSequence) throw new Violation("sequence_too_long");
    }
    if (key === "values" && parentKey === "data") {
      rows.n += rowsOf(value);
      if (rows.n > CAPS.maxRows) throw new Violation("too_many_rows");
      continue;
    }
    if (key === "datasets" && parentKey === null && value.t === "obj") {
      for (const [, set] of value.entries) {
        rows.n += rowsOf(set);
        if (rows.n > CAPS.maxRows) throw new Violation("too_many_rows");
      }
      continue;
    }
    walk(value, key, false, rows);
  }
}

function fail(violation: ChartViolation, line?: number, column?: number): ChartCheck {
  let message = CHART_MESSAGES[violation];
  if (line !== undefined && column !== undefined) {
    message = message.replace("{line}", String(line)).replace("{column}", String(column));
    return { ok: false, violation, message, line, column };
  }
  return { ok: false, violation, message };
}

export function checkChartSource(source: string): ChartCheck {
  if (utf8Length(source) > CAPS.maxSourceBytes) return fail("too_large");
  const parsed = parseJson(source);
  if (!parsed.ok) return fail("invalid_json", parsed.line, parsed.column);
  if (parsed.value.t !== "obj") return fail("not_object");
  try {
    walk(parsed.value, null, false, { n: 0 });
  } catch (err) {
    if (err instanceof Violation) return fail(err.violation);
    throw err;
  }
  return { ok: true };
}

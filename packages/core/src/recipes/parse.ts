// SPDX-License-Identifier: MIT
/**
 * The recipe header and instructions of spec 9.1.
 *
 * Decisions this file makes where the spec is silent (each recorded in the
 * conformance cases or the tests):
 *
 * - `every` and `by` are both required. A recipe without them has no
 *   schedule, so it is refused with `missing_every` or `missing_by`.
 * - Keys are lower case and case-sensitive; any other key is `unknown_key`,
 *   a key given twice is `duplicate_key`, and a non-blank header line that is
 *   not `key: value` is `bad_line`. Blank header lines are ignored. Values are
 *   trimmed of surrounding spaces and tabs.
 * - The separator is the first line that is `---` once trimmed.
 * - `scope` and `changes` values are case-sensitive (as the seed cases
 *   require). The schedule words are not: `every` takes `Day` or `MON`, and
 *   `by` takes `Hourly` (as a seed case requires), and `notify` takes `Me`.
 * - `every` is `day`, `weekday`, `month-day N` (N from 1 to 28, written with
 *   one or two digits), or one or more of `mon tue wed thu fri sat sun`
 *   separated by spaces, commas or both. Repeated days count once and come
 *   back in week order; an empty item (`mon,,tue`) is refused.
 * - `by` takes hours written with one or two digits (`8:45`), as the seed
 *   cases require, and returns them as `HH:MM`.
 * - `timezone` is a time zone database name: each `/`-separated part starts
 *   with a capital letter, and the runtime's time zone list
 *   (`Intl.supportedValuesOf("timeZone")`) must know it, either by listing it
 *   or, for the names that list leaves out (`UTC`, and links such as
 *   `Asia/Kolkata` on some runtimes), by the runtime's date formatter
 *   accepting it. A name that only differs from a listed one by case is
 *   refused. Offsets such as `+01:00` are refused. The answer depends only on
 *   the name and the runtime's own data: no files, no network.
 * - `notify` entries are separated by commas. Each is `me` or an email address
 *   (local part, `@`, a dotted domain; no display name, no angle brackets, no
 *   scheme). Addresses are lower-cased, repeats count once, and at most 10
 *   distinct entries are allowed. An empty value or an empty entry is refused.
 * - The instructions are every line below the separator, with line endings
 *   normalized to LF and surrounding whitespace trimmed. They must not be
 *   empty, and the 4,000-character bound counts Unicode code points of that
 *   trimmed text, so a character outside the Basic Multilingual Plane counts
 *   once and a CRLF counts as one character.
 */
import type { Recipe, RecipeBlock, RecipeErrorReason, RecipeEvery, RecipeParse, Weekday } from "../types.js";

/** Most characters in a recipe's instructions (spec 9.1). */
export const MAX_INSTRUCTIONS = 4000;
/** Most run times a `by` list may name. */
export const MAX_TIMES = 24;
/** Most entries in `notify`. */
export const MAX_NOTIFY = 10;

const KEYS = new Set(["every", "by", "timezone", "scope", "changes", "notify"]);
const WEEKDAYS: readonly Weekday[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

type Result<T> = { ok: true; value: T } | { ok: false; reason: RecipeErrorReason };

/** Line endings to LF: CRLF and lone CR both count as one line ending. */
export function normalizeEol(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Parse the `every` value. */
export function parseEvery(value: string): Result<RecipeEvery> {
  const v = value.trim().toLowerCase();
  const bad: Result<RecipeEvery> = { ok: false, reason: "bad_every" };
  if (v === "day") return { ok: true, value: { kind: "day" } };
  if (v === "weekday") return { ok: true, value: { kind: "weekday" } };
  if (v.startsWith("month-day")) {
    const m = /^month-day[ \t]+(\d{1,2})$/.exec(v);
    const day = m ? Number(m[1]) : 0;
    return day >= 1 && day <= 28 ? { ok: true, value: { kind: "month-day", day } } : bad;
  }
  if (v === "") return bad;
  const items = v.split(/[ \t]*,[ \t]*|[ \t]+/);
  const days = new Set<Weekday>();
  for (const item of items) {
    if (!(WEEKDAYS as readonly string[]).includes(item)) return bad;
    days.add(item as Weekday);
  }
  return { ok: true, value: { kind: "days", days: WEEKDAYS.filter((d) => days.has(d)) } };
}

/** `H:MM` or `HH:MM` to minutes past midnight, or null. */
function parseTime(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? h * 60 + min : null;
}

const formatTime = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/**
 * Parse a `by` value: one `HH:MM`; a comma-separated list of up to 24 times
 * at least an hour apart, across midnight too; `hourly` (every hour on the
 * hour); or `hourly HH:00-HH:00`, a window that includes both ends and does
 * not run past midnight. Times come back as `HH:MM`, sorted, without repeats.
 */
export function parseBy(value: string): { ok: true; times: string[] } | { ok: false; reason: RecipeErrorReason } {
  const v = value.trim();
  const bad = { ok: false as const, reason: "bad_by" as const };
  if (/^hourly$/i.test(v)) {
    return { ok: true, times: Array.from({ length: 24 }, (_, h) => formatTime(h * 60)) };
  }
  const hourly = /^hourly[ \t]+(.*)$/i.exec(v);
  if (hourly) {
    const w = /^(\d{1,2}:\d{2})[ \t]*-[ \t]*(\d{1,2}:\d{2})$/.exec(hourly[1]!);
    if (!w) return bad;
    const from = parseTime(w[1]!);
    const to = parseTime(w[2]!);
    if (from === null || to === null || from % 60 !== 0 || to % 60 !== 0 || from > to) return bad;
    const times: string[] = [];
    for (let t = from; t <= to; t += 60) times.push(formatTime(t));
    return { ok: true, times };
  }
  const minutes = new Set<number>();
  for (const item of v.split(",")) {
    const t = parseTime(item.trim());
    if (t === null) return bad;
    minutes.add(t);
  }
  const sorted = [...minutes].sort((a, b) => a - b);
  if (sorted.length > MAX_TIMES) return { ok: false, reason: "too_many_times" };
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i]! - sorted[i - 1]! < 60) return { ok: false, reason: "times_too_close" };
  }
  if (sorted.length > 1 && sorted[0]! + 1440 - sorted[sorted.length - 1]! < 60) {
    return { ok: false, reason: "times_too_close" };
  }
  return { ok: true, times: sorted.map(formatTime) };
}

let zoneList: Set<string> | null | undefined;
let zoneListLower: Map<string, string> | undefined;

function runtimeZones(): Set<string> | null {
  if (zoneList !== undefined) return zoneList;
  try {
    const list = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : null;
    zoneList = list ? new Set(list) : null;
  } catch {
    zoneList = null;
  }
  zoneListLower = new Map([...(zoneList ?? [])].map((z) => [z.toLowerCase(), z]));
  return zoneList;
}

function formatterAccepts(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** Whether `name` is a time zone name this runtime knows (see the notes at the top of this file). */
export function isTimeZone(name: string): boolean {
  if (name.length > 64 || !/^[A-Z][A-Za-z0-9_+-]*(?:\/[A-Z][A-Za-z0-9_+-]*)*$/.test(name)) return false;
  const listed = runtimeZones();
  if (listed?.has(name)) return true;
  const lowerMatch = zoneListLower?.get(name.toLowerCase());
  if (lowerMatch !== undefined && lowerMatch !== name) return false;
  if (typeof Intl === "undefined" || typeof Intl.DateTimeFormat !== "function") return listed === null;
  return formatterAccepts(name);
}

const EMAIL =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

/** Parse the `notify` value. */
export function parseNotify(value: string): Result<string[]> {
  const bad: Result<string[]> = { ok: false, reason: "bad_notify" };
  if (value.trim() === "") return bad;
  const out: string[] = [];
  for (const raw of value.split(",")) {
    const entry = raw.trim();
    let normalized: string;
    if (entry.toLowerCase() === "me") normalized = "me";
    else if (EMAIL.test(entry)) normalized = entry.toLowerCase();
    else return bad;
    if (!out.includes(normalized)) out.push(normalized);
  }
  return out.length <= MAX_NOTIFY ? { ok: true, value: out } : bad;
}

/** Parse a block's header and instructions under every rule of spec 9.1. */
export function parseRecipe(block: RecipeBlock): RecipeParse {
  const lines = normalizeEol(block.content).split("\n");
  const sep = lines.findIndex((l) => l.trim() === "---");
  if (sep < 0) return { ok: false, reason: "missing_separator" };

  const seen = new Set<string>();
  let every: RecipeEvery | null = null;
  let times: string[] | null = null;
  let timezone: string | null = null;
  let scope: Recipe["scope"] = "doc";
  let changes: Recipe["changes"] = "edit";
  let notify: string[] = [];

  for (let i = 0; i < sep; i++) {
    // The opening fence is line 1 of the block, so content line i is line i + 2.
    const line = i + 2;
    const t = lines[i]!.trim();
    if (t === "") continue;
    const m = /^([A-Za-z][A-Za-z0-9_-]*)[ \t]*:(.*)$/.exec(t);
    if (!m) return { ok: false, reason: "bad_line", line };
    const key = m[1]!;
    const value = m[2]!.trim();
    if (!KEYS.has(key)) return { ok: false, reason: "unknown_key", line };
    if (seen.has(key)) return { ok: false, reason: "duplicate_key", line };
    seen.add(key);
    switch (key) {
      case "every": {
        const r = parseEvery(value);
        if (!r.ok) return { ok: false, reason: r.reason, line };
        every = r.value;
        break;
      }
      case "by": {
        const r = parseBy(value);
        if (!r.ok) return { ok: false, reason: r.reason, line };
        times = r.times;
        break;
      }
      case "timezone":
        if (!isTimeZone(value)) return { ok: false, reason: "bad_timezone", line };
        timezone = value;
        break;
      case "scope":
        if (value !== "doc" && value !== "folder") return { ok: false, reason: "bad_scope", line };
        scope = value;
        break;
      case "changes":
        if (value !== "edit" && value !== "suggest") return { ok: false, reason: "bad_changes", line };
        changes = value;
        break;
      case "notify": {
        const r = parseNotify(value);
        if (!r.ok) return { ok: false, reason: r.reason, line };
        notify = r.value;
        break;
      }
    }
  }
  if (!every) return { ok: false, reason: "missing_every" };
  if (!times) return { ok: false, reason: "missing_by" };

  const instructions = lines
    .slice(sep + 1)
    .join("\n")
    .trim();
  if (instructions === "") return { ok: false, reason: "empty_instructions" };
  let count = 0;
  for (const _ of instructions) {
    if (++count > MAX_INSTRUCTIONS) return { ok: false, reason: "instructions_too_long" };
  }
  return { ok: true, recipe: { every, times, timezone, scope, changes, notify, instructions } };
}

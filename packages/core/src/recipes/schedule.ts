// SPDX-License-Identifier: MIT
/**
 * When a recipe is due (spec 9.5), as pure functions over instants.
 *
 * - A recipe's scheduled times are dates and wall-clock times in its
 *   `timezone`, or in UTC when it has none. Dates come from `every`, times
 *   from `by` (already expanded by the parser: `hourly` is 24 times, a window
 *   is each hour in it).
 * - A wall-clock time the clocks jump over moves forward by the length of the
 *   jump; one the clocks pass twice is scheduled at its first occurrence;
 *   scheduled times on the same instant count once.
 * - Due: some scheduled time lies after the start point (the last run, or the
 *   approval when there is none) and at or before now. The run is for the
 *   latest such time.
 *
 * Zone offsets come from the platform's date formatter (`Intl`), the only
 * source of zone rules a runtime with no dependencies has. A recipe without a
 * zone needs no formatter. Call `checkRunZone` first: with a zone the
 * formatter does not accept, these functions throw `zone_unsupported`.
 */
import { AquaMarkError, type Recipe, type Weekday } from "../types.js";
import { ZONE_UNSUPPORTED, zoneSupported } from "./zones.js";

/** The parts of a recipe a schedule needs. */
export type Schedule = Pick<Recipe, "every" | "times" | "timezone">;

/** When a recipe is due, from `dueAt`. */
export interface DueResult {
  /** True when a scheduled time lies after the start point and at or before now. */
  due: boolean;
  /** The scheduled time the run is for (the latest one owed), or null when not due. */
  for: Date | null;
  /** The first scheduled time after both now and the start point. */
  next: Date;
}

/** What `dueAt` takes. */
export interface DueInput {
  /** The earliest approval recorded for the block's current text. */
  approved: Date;
  /** The start of the last run that counts (spec 9.5), or null when it has never run. */
  lastRun: Date | null;
  now: Date;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Days searched on either side of an instant. Every schedule has a time at least once in 31 days. */
const SEARCH_DAYS = 64;
const WEEK: readonly Weekday[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: string): Intl.DateTimeFormat {
  let f = formatters.get(zone);
  if (!f) {
    if (!zoneSupported(zone)) throw new AquaMarkError(ZONE_UNSUPPORTED, "this runtime cannot compute times in the recipe's zone");
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
      era: "short",
    });
    formatters.set(zone, f);
  }
  return f;
}

/** The zone's offset from UTC at instant `t`, in milliseconds (local minus UTC). */
function offsetAt(zone: string | null, t: number): number {
  if (zone === null) return 0;
  const parts = formatter(zone).formatToParts(new Date(t));
  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? 0);
  let year = get("year");
  if (parts.find((p) => p.type === "era")?.value === "BC") year = 1 - year;
  const wall = Date.UTC(year, get("month") - 1, get("day"), get("hour") % 24, get("minute"), get("second"));
  // Whole seconds: the formatter drops milliseconds.
  return wall - (t - (((t % 1000) + 1000) % 1000));
}

/**
 * The instant of a wall-clock time `wall` (milliseconds of the date and time
 * as if they were UTC) in `zone`, under spec 9.5: a skipped time moves
 * forward by the jump, a repeated one takes its first occurrence. Assumes at
 * most one change of offset within 15 hours either side, true of every zone.
 */
function instantOf(zone: string | null, wall: number): number {
  if (zone === null) return wall;
  const before = offsetAt(zone, wall - 15 * HOUR);
  const after = offsetAt(zone, wall + 15 * HOUR);
  const valid = [before, after].map((o) => wall - o).filter((t) => offsetAt(zone, t) === wall - t);
  if (valid.length > 0) return Math.min(...valid);
  // In a gap: read the time with the offset before the jump, which lands it as far past the jump as it was into it.
  return wall - before;
}

/** The zone's calendar date of instant `t`, as a UTC midnight in milliseconds. */
function localDate(zone: string | null, t: number): number {
  const wall = t + offsetAt(zone, t);
  return wall - (((wall % DAY) + DAY) % DAY);
}

function minutesOf(time: string): number {
  const [h, m] = time.split(":");
  return Number(h) * 60 + Number(m);
}

function dateMatches(s: Schedule, date: number): boolean {
  const d = new Date(date);
  const weekday = WEEK[d.getUTCDay()]!;
  switch (s.every.kind) {
    case "day":
      return true;
    case "weekday":
      return weekday !== "sat" && weekday !== "sun";
    case "days":
      return s.every.days.includes(weekday);
    case "month-day":
      return d.getUTCDate() === s.every.day;
  }
}

/** The scheduled instants that come from the date `date` (a UTC midnight). */
function instantsOn(s: Schedule, date: number): number[] {
  if (!dateMatches(s, date)) return [];
  return s.times.map((t) => instantOf(s.timezone, date + minutesOf(t) * MINUTE));
}

/** The latest scheduled time at or before `at`, or null when there is none in the search window. */
export function scheduledAtOrBefore(s: Schedule, at: Date): Date | null {
  const t = at.getTime();
  const today = localDate(s.timezone, t);
  let best: number | null = null;
  let foundOn: number | null = null;
  for (let k = -1; k <= SEARCH_DAYS; k++) {
    const date = today - k * DAY;
    // A moved time stays within a day of its date, so one more date past the first hit is enough.
    if (foundOn !== null && date < foundOn - DAY) break;
    for (const x of instantsOn(s, date)) {
      if (x <= t && (best === null || x > best)) {
        best = x;
        foundOn ??= date;
      }
    }
  }
  return best === null ? null : new Date(best);
}

/** The first scheduled time strictly after `at`. */
export function scheduledAfter(s: Schedule, at: Date): Date {
  const t = at.getTime();
  const today = localDate(s.timezone, t);
  let best: number | null = null;
  let foundOn: number | null = null;
  for (let k = -1; k <= SEARCH_DAYS; k++) {
    const date = today + k * DAY;
    if (foundOn !== null && date > foundOn + DAY) break;
    for (const x of instantsOn(s, date)) {
      if (x > t && (best === null || x < best)) {
        best = x;
        foundOn ??= date;
      }
    }
  }
  if (best === null) throw new AquaMarkError("no_schedule", "the recipe has no scheduled time");
  return new Date(best);
}

/**
 * Every scheduled time after `from` and at or before `to`, in order, at most
 * `limit` of them (default 1000).
 */
export function scheduledTimes(s: Schedule, from: Date, to: Date, limit = 1000): Date[] {
  const out: Date[] = [];
  let at = from;
  while (out.length < limit) {
    const next = scheduledAfter(s, at);
    if (next.getTime() > to.getTime()) break;
    out.push(next);
    at = next;
  }
  return out;
}

/**
 * Whether a recipe is due (spec 9.5). The start point is `lastRun` when there
 * is one, else `approved`. Due when a scheduled time lies after the start
 * point and at or before `now`; `for` is the latest such time. `next` is the
 * first scheduled time after both `now` and the start point.
 */
export function dueAt(s: Schedule, input: DueInput): DueResult {
  const start = (input.lastRun ?? input.approved).getTime();
  const now = input.now.getTime();
  const latest = scheduledAtOrBefore(s, input.now);
  const due = latest !== null && latest.getTime() > start;
  return { due, for: due ? latest : null, next: scheduledAfter(s, new Date(Math.max(start, now))) };
}

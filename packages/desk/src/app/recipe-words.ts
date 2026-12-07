// SPDX-License-Identifier: MIT
/** A recipe's header in plain words, for the Recipes panel. Pure functions. */
import type { Recipe, RecipeErrorReason, Weekday } from "@aquamark/core";

const DAY_NAMES: Record<Weekday, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/** "a", "a and b", "a, b and c". */
export function listWords(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  const suffix: Record<number, string> = { 1: "st", 2: "nd", 3: "rd" };
  return `${n}${suffix[n % 10] ?? "th"}`;
}

function timesWords(times: string[]): string {
  if (times.length === 24) return "every hour, on the hour";
  // A run of whole hours one hour apart reads as a window.
  const hours = times.map((t) => (t.endsWith(":00") ? Number(t.slice(0, 2)) : NaN));
  if (times.length >= 3 && hours.every((h, i) => !Number.isNaN(h) && (i === 0 || h === (hours[i - 1] as number) + 1))) {
    return `every hour from ${times[0]} to ${times[times.length - 1]}`;
  }
  return `at ${listWords(times)}`;
}

/** When the recipe runs, in one sentence. */
export function scheduleWords(r: Pick<Recipe, "every" | "times" | "timezone">): string {
  let days: string;
  switch (r.every.kind) {
    case "day":
      days = "Every day";
      break;
    case "weekday":
      days = "Every weekday (Monday to Friday)";
      break;
    case "days":
      days = `Every ${listWords(r.every.days.map((d) => DAY_NAMES[d]))}`;
      break;
    case "month-day":
      days = `On the ${ordinal(r.every.day)} of every month`;
      break;
  }
  const zone = r.timezone ? `${r.timezone} time` : "UTC";
  return `${days}, ${timesWords(r.times)} (${zone}).`;
}

/** What a run may change, in one sentence. */
export function powersWords(r: Pick<Recipe, "scope" | "changes" | "notify">): string[] {
  const out: string[] = [];
  out.push(r.scope === "doc" ? "It may change only this document." : "It may change the documents in this folder and create up to three new ones.");
  out.push(r.changes === "edit" ? "It changes the text directly." : "It proposes its changes as suggestions, for a person to accept or reject.");
  if (r.notify.length > 0) out.push(`It may notify ${r.notify.length === 1 ? "one person" : `${r.notify.length} people`} named in the block.`);
  return out;
}

const REASONS: Record<RecipeErrorReason, string> = {
  missing_separator: "it has no line of three dashes between the settings and the instructions",
  bad_line: "a settings line is not of the form key: value",
  unknown_key: "it has a setting this version does not know",
  duplicate_key: "a setting appears twice",
  missing_every: "it does not say which days it runs (every)",
  bad_every: "the days it runs (every) are not in a form the format allows",
  missing_by: "it does not say at what time it runs (by)",
  bad_by: "the time it runs (by) is not in a form the format allows",
  times_too_close: "two of its run times are less than an hour apart",
  too_many_times: "it has more run times than the format allows",
  bad_timezone: "its time zone is not a known zone name",
  bad_scope: "its scope is neither doc nor folder",
  bad_changes: "its changes setting is neither edit nor suggest",
  bad_notify: "a notify entry is neither me nor an email address",
  instructions_too_long: "its instructions are too long",
  empty_instructions: "it has no instructions",
};

/** Why a block does not parse, in words. */
export function reasonWords(reason: string | null | undefined): string {
  return (reason && REASONS[reason as RecipeErrorReason]) || "it breaks a rule of the format";
}

const OUTCOMES: Record<string, string> = {
  done: "it ran and made its changes",
  nothing_to_change: "it ran and found nothing to change",
  skipped: "it was skipped",
  failed: "it failed",
};

/** How a run ended, in words. */
export function outcomeWords(outcome: string, reason?: string, violation?: string): string {
  const base = OUTCOMES[outcome] ?? outcome;
  const why = violation ?? reason;
  return why ? `${base} (${why.replace(/_/g, " ")})` : base;
}

/** A time for people: the local date and time, with the exact instant kept for the title. */
export function whenWords(iso: string, locale?: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  return new Date(t).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
}

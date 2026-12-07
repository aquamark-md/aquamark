// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { dueAt, findRecipe, parseRecipe, scheduledAfter, scheduledAtOrBefore, scheduledTimes } from "../../src/recipes/index.js";
import type { Recipe } from "../../src/types.js";

const recipe = (header: string): Recipe => {
  const r = parseRecipe(findRecipe(`\`\`\`mica-recipe\n${header}\n---\nRefresh the table.\n\`\`\`\n`)!);
  if (!r.ok) throw new Error(r.reason);
  return r.recipe;
};
const at = (s: string): Date => new Date(s);
const iso = (d: Date | null): string | null => (d ? d.toISOString().replace(".000Z", "Z") : null);
const times = (r: Recipe, from: string, to: string): (string | null)[] => scheduledTimes(r, at(from), at(to)).map(iso);

describe("scheduled times", () => {
  it("expand every day and one time in UTC when there is no zone", () => {
    expect(times(recipe("every: day\nby: 09:00"), "2026-03-01T00:00:00Z", "2026-03-04T00:00:00Z")).toEqual([
      "2026-03-01T09:00:00Z",
      "2026-03-02T09:00:00Z",
      "2026-03-03T09:00:00Z",
    ]);
  });

  it("expand weekday to Monday through Friday", () => {
    const got = times(recipe("every: weekday\nby: 08:00"), "2026-03-05T00:00:00Z", "2026-03-10T00:00:00Z");
    expect(got).toEqual(["2026-03-05T08:00:00Z", "2026-03-06T08:00:00Z", "2026-03-09T08:00:00Z"]);
  });

  it("expand an hourly window, both ends included", () => {
    const got = times(recipe("every: day\nby: hourly 9:00-11:00"), "2026-03-02T00:00:00Z", "2026-03-02T23:59:00Z");
    expect(got).toEqual(["2026-03-02T09:00:00Z", "2026-03-02T10:00:00Z", "2026-03-02T11:00:00Z"]);
  });

  it("expand hourly to 24 times a day", () => {
    expect(scheduledTimes(recipe("every: day\nby: hourly"), at("2026-03-02T00:00:00Z"), at("2026-03-03T00:00:00Z"))).toHaveLength(24);
  });

  it("expand month-day N to the Nth of each month", () => {
    const got = times(recipe("every: month-day 28\nby: 12:00"), "2026-01-01T00:00:00Z", "2026-04-01T00:00:00Z");
    expect(got).toEqual(["2026-01-28T12:00:00Z", "2026-02-28T12:00:00Z", "2026-03-28T12:00:00Z"]);
  });

  it("move a time the clocks jump over forward by the jump", () => {
    const r = recipe("every: day\nby: 02:30\ntimezone: America/New_York");
    expect(times(r, "2026-03-07T00:00:00Z", "2026-03-10T00:00:00Z")).toEqual([
      "2026-03-07T07:30:00Z",
      "2026-03-08T07:30:00Z",
      "2026-03-09T06:30:00Z",
    ]);
  });

  it("take a 30-minute jump into account", () => {
    // Lord Howe Island moves its clocks by half an hour: 02:00 to 02:30 on 2026-10-04.
    const r = recipe("every: day\nby: 02:15\ntimezone: Australia/Lord_Howe");
    expect(iso(scheduledAfter(r, at("2026-10-03T12:00:00Z")))).toBe("2026-10-03T15:45:00Z");
  });

  it("schedule a repeated wall-clock time once, at its first occurrence", () => {
    const r = recipe("every: day\nby: 01:30\ntimezone: America/New_York");
    expect(times(r, "2026-10-31T12:00:00Z", "2026-11-02T12:00:00Z")).toEqual(["2026-11-01T05:30:00Z", "2026-11-02T06:30:00Z"]);
  });

  it("count times that land on the same instant once", () => {
    const r = recipe("every: day\nby: hourly 1:00-4:00\ntimezone: America/New_York");
    expect(times(r, "2026-03-08T00:00:00Z", "2026-03-08T12:00:00Z")).toEqual([
      "2026-03-08T06:00:00Z",
      "2026-03-08T07:00:00Z",
      "2026-03-08T08:00:00Z",
    ]);
  });

  it("use the zone's calendar for dates and days of the week", () => {
    const r = recipe("every: mon\nby: 08:00\ntimezone: Asia/Tokyo");
    expect(iso(scheduledAtOrBefore(r, at("2026-03-08T23:30:00Z")))).toBe("2026-03-08T23:00:00Z");
    expect(iso(scheduledAfter(r, at("2026-03-08T23:00:00Z")))).toBe("2026-03-15T23:00:00Z");
  });

  it("find the previous day's time just before today's", () => {
    const r = recipe("every: day\nby: 09:00");
    expect(iso(scheduledAtOrBefore(r, at("2026-03-02T08:59:59Z")))).toBe("2026-03-01T09:00:00Z");
  });

  it("throw zone_unsupported for a zone the runtime cannot compute with", () => {
    const r = { ...recipe("every: day\nby: 09:00"), timezone: "Not/AZone" };
    expect(() => scheduledAfter(r, at("2026-03-02T00:00:00Z"))).toThrow(expect.objectContaining({ code: "zone_unsupported" }));
  });
});

describe("dueAt", () => {
  const daily = recipe("every: day\nby: 09:00");

  it("waits for the first scheduled time after approval when the recipe has never run", () => {
    const before = dueAt(daily, { approved: at("2026-03-02T10:00:00Z"), lastRun: null, now: at("2026-03-03T08:59:59Z") });
    expect(before).toEqual({ due: false, for: null, next: at("2026-03-03T09:00:00Z") });
    const then = dueAt(daily, { approved: at("2026-03-02T10:00:00Z"), lastRun: null, now: at("2026-03-03T09:00:00Z") });
    expect(then).toEqual({ due: true, for: at("2026-03-03T09:00:00Z"), next: at("2026-03-04T09:00:00Z") });
  });

  it("collapses missed times into one run for the latest", () => {
    const r = dueAt(daily, { approved: at("2026-01-01T00:00:00Z"), lastRun: at("2026-03-02T09:01:00Z"), now: at("2026-03-06T12:00:00Z") });
    expect(r).toEqual({ due: true, for: at("2026-03-06T09:00:00Z"), next: at("2026-03-07T09:00:00Z") });
  });

  it("is not due again after a run that started after the scheduled time", () => {
    const r = dueAt(daily, { approved: at("2026-01-01T00:00:00Z"), lastRun: at("2026-03-03T09:30:00Z"), now: at("2026-03-03T18:00:00Z") });
    expect(r.due).toBe(false);
  });

  it("gives next after the start point when that is later than now", () => {
    const r = dueAt(daily, { approved: at("2026-03-05T10:00:00Z"), lastRun: null, now: at("2026-03-04T10:00:00Z") });
    expect(r).toEqual({ due: false, for: null, next: at("2026-03-06T09:00:00Z") });
  });
});

// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { findRecipe, isTimeZone, parseBy, parseRecipe } from "../../src/recipes/index.js";
import type { RecipeParse } from "../../src/types.js";

const fence = (header: string, instructions = "Update the list.", eol = "\n"): string =>
  ["```mica-recipe", ...header.split("\n"), "---", instructions, "```", ""].join(eol);
const parse = (header: string, instructions?: string, eol?: string): RecipeParse =>
  parseRecipe(findRecipe(fence(header, instructions, eol))!);
const reason = (header: string, instructions?: string): string | undefined => {
  const r = parse(header, instructions);
  return r.ok ? undefined : r.reason;
};

describe("parseRecipe", () => {
  it("parses the spec's example", () => {
    const r = parse("every: mon\nby: 08:45\ntimezone: America/New_York");
    expect(r).toEqual({
      ok: true,
      recipe: {
        every: { kind: "days", days: ["mon"] },
        times: ["08:45"],
        timezone: "America/New_York",
        scope: "doc",
        changes: "edit",
        notify: [],
        instructions: "Update the list.",
      },
    });
  });

  it("reads CRLF blocks", () => {
    const r = parse("every: day\nby: 08:00\nscope: folder", "Line one.\nLine two.", "\r\n");
    expect(r.ok && r.recipe.scope).toBe("folder");
    expect(r.ok && r.recipe.instructions).toBe("Line one.\nLine two.");
  });

  it("requires every and by", () => {
    expect(reason("by: 08:00")).toBe("missing_every");
    expect(reason("every: day")).toBe("missing_by");
    expect(reason("")).toBe("missing_every");
  });

  it("requires the separator", () => {
    const block = findRecipe("```mica-recipe\nevery: day\nby: 08:00\nUpdate the list.\n```\n")!;
    expect(parseRecipe(block)).toEqual({ ok: false, reason: "missing_separator" });
    const unclosed = findRecipe("```mica-recipe\nevery: day\n")!;
    expect(parseRecipe(unclosed)).toEqual({ ok: false, reason: "missing_separator" });
  });

  it("takes the first --- line as the separator, spaces around it allowed", () => {
    const r = parseRecipe(findRecipe("```mica-recipe\nevery: day\nby: 08:00\n  ---  \nOne.\n---\nTwo.\n```\n")!);
    expect(r.ok && r.recipe.instructions).toBe("One.\n---\nTwo.");
  });

  it("refuses malformed, unknown and repeated keys with their line", () => {
    expect(parse("every: day\nby: 08:00\njust words")).toEqual({ ok: false, reason: "bad_line", line: 4 });
    expect(parse("every: day\nby: 08:00\ncolor: blue")).toEqual({ ok: false, reason: "unknown_key", line: 4 });
    expect(parse("Every: day\nby: 08:00")).toEqual({ ok: false, reason: "unknown_key", line: 2 });
    expect(parse("every: day\nby: 08:00\nby: 09:00")).toEqual({ ok: false, reason: "duplicate_key", line: 4 });
    expect(parse("every: day\nby: 08:00\ntimezone: Mars/Base")).toEqual({ ok: false, reason: "bad_timezone", line: 4 });
  });

  it("ignores blank header lines and spaces around keys and values", () => {
    const r = parse("  every :  day  \n\n\tby: 08:00\t");
    expect(r.ok && r.recipe.times).toEqual(["08:00"]);
  });

  it("reads every", () => {
    const every = (v: string): unknown => {
      const r = parse(`every: ${v}\nby: 08:00`);
      return r.ok ? r.recipe.every : r.reason;
    };
    expect(every("day")).toEqual({ kind: "day" });
    expect(every("weekday")).toEqual({ kind: "weekday" });
    expect(every("Day")).toEqual({ kind: "day" });
    expect(every("fri mon")).toEqual({ kind: "days", days: ["mon", "fri"] });
    expect(every("mon, wed,fri")).toEqual({ kind: "days", days: ["mon", "wed", "fri"] });
    expect(every("MON tue tue")).toEqual({ kind: "days", days: ["mon", "tue"] });
    expect(every("sun sat thu")).toEqual({ kind: "days", days: ["thu", "sat", "sun"] });
    expect(every("month-day 1")).toEqual({ kind: "month-day", day: 1 });
    expect(every("month-day 28")).toEqual({ kind: "month-day", day: 28 });
    expect(every("month-day  05")).toEqual({ kind: "month-day", day: 5 });
    for (const bad of ["", "days", "weekdays", "monday", "mon,,tue", "mon,", "month-day 0", "month-day 29", "month-day", "month-day 1 2", "month-day x", "day mon", "hourly"]) {
      expect(every(bad)).toBe("bad_every");
    }
  });

  it("reads scope, changes and notify", () => {
    const r = parse("every: day\nby: 08:00\nscope: folder\nchanges: suggest\nnotify: me, Lee.Park@Example.com, me");
    expect(r.ok && [r.recipe.scope, r.recipe.changes, r.recipe.notify]).toEqual([
      "folder",
      "suggest",
      ["me", "lee.park@example.com"],
    ]);
    expect(reason("every: day\nby: 08:00\nscope: Doc")).toBe("bad_scope");
    expect(reason("every: day\nby: 08:00\nchanges: Edit")).toBe("bad_changes");
    for (const bad of ["", "me,", ",me", "Lee", "lee@", "@example.com", "lee@example", "<lee@example.com>", "mailto:lee@example.com", "lee park@example.com"]) {
      expect(reason(`every: day\nby: 08:00\nnotify: ${bad}`)).toBe("bad_notify");
    }
  });

  it("reads timezone", () => {
    const r = parse("every: day\nby: 08:00\ntimezone: Europe/Paris");
    expect(r.ok && r.recipe.timezone).toBe("Europe/Paris");
    const none = parse("every: day\nby: 08:00");
    expect(none.ok && none.recipe.timezone).toBeNull();
    expect(reason("every: day\nby: 08:00\ntimezone:")).toBe("bad_timezone");
  });

  it("bounds the instructions at 4,000 characters, counted as code points", () => {
    const ok = "x".repeat(4000);
    expect(parse("every: day\nby: 08:00", ok).ok).toBe(true);
    expect(reason("every: day\nby: 08:00", "x".repeat(4001))).toBe("instructions_too_long");
    // 4,000 characters outside the Basic Multilingual Plane are 8,000 UTF-16 units but 4,000 characters.
    expect(parse("every: day\nby: 08:00", "😀".repeat(4000)).ok).toBe(true);
    expect(reason("every: day\nby: 08:00", "😀".repeat(4001))).toBe("instructions_too_long");
    // Surrounding whitespace is not counted; CRLF counts as one character.
    expect(parse("every: day\nby: 08:00", `\n\n  ${"x".repeat(4000)}  \n`).ok).toBe(true);
    const lines = Array.from({ length: 2000 }, () => "x").join("\n");
    expect(parse("every: day\nby: 08:00", lines, "\r\n").ok).toBe(true);
  });

  it("refuses empty instructions", () => {
    expect(reason("every: day\nby: 08:00", "")).toBe("empty_instructions");
    expect(reason("every: day\nby: 08:00", "  \n\t\n")).toBe("empty_instructions");
  });
});

describe("parseBy", () => {
  const times = (v: string): unknown => {
    const r = parseBy(v);
    return r.ok ? r.times : r.reason;
  };

  it("reads one time, with or without a leading zero", () => {
    expect(times("08:45")).toEqual(["08:45"]);
    expect(times("8:45")).toEqual(["08:45"]);
    expect(times("0:00")).toEqual(["00:00"]);
    expect(times("23:59")).toEqual(["23:59"]);
  });

  it("refuses what is not a 24-hour time", () => {
    for (const bad of ["", "24:00", "12:60", "8:5", "08:45:00", "8:45 am", "noon", "0845", "08.45", "+08:00", " , "]) {
      expect(times(bad)).toBe("bad_by");
    }
  });

  it("reads lists: sorted, repeats once, an hour apart across midnight", () => {
    expect(times("17:00, 08:00, 12:30")).toEqual(["08:00", "12:30", "17:00"]);
    expect(times("08:00,8:00")).toEqual(["08:00"]);
    expect(times("23:30, 00:30")).toEqual(["00:30", "23:30"]);
    expect(times("08:00, 08:59")).toBe("times_too_close");
    expect(times("23:01, 00:00")).toBe("times_too_close");
    expect(times("08:00, ")).toBe("bad_by");
  });

  it("allows 24 times and refuses 25", () => {
    const day = Array.from({ length: 24 }, (_, h) => `${h}:15`).join(", ");
    expect((times(day) as string[]).length).toBe(24);
    expect(times(`${day}, 23:45`)).toBe("too_many_times");
  });

  it("reads hourly and hourly windows", () => {
    expect((times("hourly") as string[]).length).toBe(24);
    expect(times("HOURLY")).toHaveLength(24);
    expect(times("hourly 07:00-09:00")).toEqual(["07:00", "08:00", "09:00"]);
    expect(times("hourly 0:00 - 1:00")).toEqual(["00:00", "01:00"]);
    expect(times("hourly 23:00-23:00")).toEqual(["23:00"]);
    for (const bad of ["hourly 07:00", "hourly 07:30-09:30", "hourly 09:00-07:00", "hourly 07:00-24:00", "hourly-07:00-09:00", "hourly 7-9", "hourly, 08:00"]) {
      expect(times(bad)).toBe("bad_by");
    }
  });
});

describe("isTimeZone", () => {
  it("knows zone names, and UTC", () => {
    for (const z of ["America/New_York", "Europe/Paris", "Asia/Tokyo", "UTC", "Etc/UTC", "America/Argentina/Buenos_Aires"]) {
      expect(isTimeZone(z)).toBe(true);
    }
  });

  it("refuses offsets, unknown names and wrong case", () => {
    for (const z of ["", "+01:00", "Mars/Base", "america/new_york", "America/New_york", "America/", "/UTC", "America//New_York", "local"]) {
      expect(isTimeZone(z)).toBe(false);
    }
  });
});

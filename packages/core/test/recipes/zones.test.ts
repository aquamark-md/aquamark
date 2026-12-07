// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TIME_ZONE_NAMES,
  TIME_ZONE_RELEASE,
  ZONE_UNSUPPORTED,
  checkRunZone,
  findRecipe,
  isTimeZone,
  parseRecipe,
  zoneSupported,
} from "../../src/recipes/index.js";

const recipe = (zone: string): string => `\`\`\`mica-recipe\nevery: day\nby: 08:00\ntimezone: ${zone}\n---\nUpdate the list.\n\`\`\`\n`;
const parseZone = (zone: string) => parseRecipe(findRecipe(recipe(zone))!);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the shipped zone list", () => {
  it("records its database release", () => {
    expect(TIME_ZONE_RELEASE).toMatch(/^\d{4}[a-z]+$/);
  });

  it("is sorted, has no repeats, and every name has the shape of a zone name", () => {
    expect(TIME_ZONE_NAMES.length).toBeGreaterThan(400);
    expect([...TIME_ZONE_NAMES].sort()).toEqual(TIME_ZONE_NAMES);
    expect(new Set(TIME_ZONE_NAMES).size).toBe(TIME_ZONE_NAMES.length);
    for (const name of TIME_ZONE_NAMES) expect(name).toMatch(/^[A-Z][A-Za-z0-9_+-]*(?:\/[A-Z][A-Za-z0-9_+-]*)*$/);
  });

  it("holds Zone names and Link names, backward-compatible ones included", () => {
    for (const z of ["America/New_York", "Europe/Paris", "Etc/UTC", "Etc/GMT-14", "Factory"]) expect(isTimeZone(z)).toBe(true);
    for (const z of ["UTC", "GMT", "US/Pacific", "Asia/Calcutta", "Europe/Kiev", "EST5EDT", "America/Buenos_Aires"]) expect(isTimeZone(z)).toBe(true);
  });
});

describe("isTimeZone", () => {
  it("refuses names outside the list, even ones some runtimes accept", () => {
    for (const z of ["US/Pacific-New", "SystemV/AST4", "Canada/East-Saskatchewan", "Mars/Base", "local", "+01:00", ""]) {
      expect(isTimeZone(z)).toBe(false);
    }
  });

  it("keeps the database's letter case exactly", () => {
    for (const z of ["europe/paris", "EUROPE/PARIS", "US/PACIFIC", "Asia/CALCUTTA", "Europe/KYIV", "utc", "Utc", "etc/utc"]) {
      expect(isTimeZone(z)).toBe(false);
    }
  });

  it("never asks the runtime", () => {
    vi.stubGlobal("Intl", undefined);
    expect(isTimeZone("Europe/Paris")).toBe(true);
    expect(isTimeZone("SystemV/AST4")).toBe(false);
    expect(parseZone("Asia/Calcutta").ok).toBe(true);
    expect(parseZone("asia/calcutta")).toEqual({ ok: false, reason: "bad_timezone", line: 4 });
  });
});

describe("zoneSupported and checkRunZone", () => {
  it("accept a zone this runtime computes with", () => {
    expect(zoneSupported("Europe/Paris")).toBe(true);
    expect(checkRunZone({ timezone: "Europe/Paris" })).toEqual({ ok: true });
  });

  it("let a recipe without a timezone run", () => {
    vi.stubGlobal("Intl", undefined);
    expect(checkRunZone({ timezone: null })).toEqual({ ok: true });
  });

  it("report zone_unsupported when the runtime refuses a valid name, and the recipe stays valid", () => {
    const Real = Intl.DateTimeFormat;
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locale?: string, options?: Intl.DateTimeFormatOptions) {
      if (options?.timeZone === "Pacific/Kanton") throw new RangeError("unknown zone");
      return new Real(locale, options);
    } as unknown as typeof Intl.DateTimeFormat);
    expect(zoneSupported("Pacific/Kanton")).toBe(false);
    expect(checkRunZone({ timezone: "Pacific/Kanton" })).toEqual({ ok: false, reason: ZONE_UNSUPPORTED });
    expect(ZONE_UNSUPPORTED).toBe("zone_unsupported");
    expect(zoneSupported("Europe/Paris")).toBe(true);
    const parsed = parseZone("Pacific/Kanton");
    expect(parsed.ok && parsed.recipe.timezone).toBe("Pacific/Kanton");
  });

  it("report zone_unsupported for every zone when the runtime has no date formatter", () => {
    vi.stubGlobal("Intl", undefined);
    expect(checkRunZone({ timezone: "Europe/Paris" })).toEqual({ ok: false, reason: "zone_unsupported" });
  });
});

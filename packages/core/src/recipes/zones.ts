// SPDX-License-Identifier: MIT
/**
 * Time zone names for a recipe's `timezone` (spec 9.1), and whether this
 * runtime can compute times in one (spec 9.3).
 *
 * - A name is valid when it is a Zone or Link name in the IANA Time Zone
 *   Database, written exactly as the database writes it, letter case
 *   included. The names come from `zones.generated.ts`, written by
 *   `scripts/generate-zones.mjs` from a pinned release, which
 *   `TIME_ZONE_RELEASE` names. Validity never asks the runtime, so a recipe is
 *   valid or invalid the same way on every machine.
 * - Whether a valid name can be computed with is a question about the
 *   runtime: its date formatter must accept the name. When it does not, a
 *   run of the recipe is skipped with `zone_unsupported`; the recipe itself
 *   stays valid.
 */
import type { Recipe } from "../types.js";
import { TIME_ZONE_NAMES, TIME_ZONE_RELEASE } from "./zones.generated.js";

export { TIME_ZONE_NAMES, TIME_ZONE_RELEASE };

/** Why a run cannot start because of its zone (spec 9.3). */
export const ZONE_UNSUPPORTED = "zone_unsupported";

const NAMES: ReadonlySet<string> = new Set(TIME_ZONE_NAMES);

/** Whether `name` is a Zone or Link name of the pinned database release, in its exact letter case. */
export function isTimeZone(name: string): boolean {
  return NAMES.has(name);
}

/**
 * Whether this runtime can compute times in the zone `name`: its date
 * formatter accepts the name. Says nothing about whether the name is valid.
 */
export function zoneSupported(name: string): boolean {
  if (typeof Intl === "undefined" || typeof Intl.DateTimeFormat !== "function") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether a run of this recipe can compute its times here (spec 9.3). A
 * recipe without `timezone` always can. When the runtime cannot compute times
 * in the recipe's zone, the run ends `skipped` with `zone_unsupported`.
 */
export function checkRunZone(recipe: Pick<Recipe, "timezone">): { ok: true } | { ok: false; reason: typeof ZONE_UNSUPPORTED } {
  if (recipe.timezone === null || zoneSupported(recipe.timezone)) return { ok: true };
  return { ok: false, reason: ZONE_UNSUPPORTED };
}

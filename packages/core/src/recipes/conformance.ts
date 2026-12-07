// SPDX-License-Identifier: MIT
/**
 * Conformance handler for the recipe areas: `recipe-blocks` (op `strip`),
 * `recipe-schedules` (op `parse`), `recipe-runs` (ops `hash` and `check`) and
 * `recipe-due` (op `due`). See conformance/README.md and the README.md in
 * conformance/cases/recipe-runs and conformance/cases/recipe-due.
 */
import { UNSUPPORTED, type CaseInput } from "../conformance/protocol.js";
import type { RunAction } from "../types.js";
import { approvalHash, checkRunAction, dueAt, findRecipe, parseRecipe, runPolicy, stripRecipes } from "./index.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** An RFC 3339 time with a `Z` or an offset, or null. */
function time(v: unknown): Date | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(v)) return null;
  const t = Date.parse(v);
  return Number.isNaN(t) ? null : new Date(t);
}

/** An instant as RFC 3339 in UTC, to the second. */
const iso = (d: Date): string => d.toISOString().replace(/\.\d{3}Z$/, "Z");

/** Read a run action from a case: `as_suggestion` is the edit flag. */
function readAction(raw: unknown): RunAction | null {
  if (typeof raw !== "object" || raw === null) return null;
  const a = raw as Record<string, unknown>;
  switch (a.type) {
    case "edit":
      return { type: "edit", path: str(a.path), asSuggestion: a.as_suggestion === true };
    case "create":
    case "move":
    case "rename":
    case "delete":
    case "share":
    case "change_recipe":
      return { type: a.type, path: str(a.path) } as RunAction;
    case "notify":
      return { type: "notify", to: str(a.to) };
    default:
      return null;
  }
}

export function handle(input: CaseInput): unknown {
  if (input.area === "recipe-blocks" && input.op === "strip") {
    const r = stripRecipes(str(input.markdown));
    return { output: r.text, removed: r.removed };
  }
  if (input.area === "recipe-schedules" && input.op === "parse") {
    const block = findRecipe(str(input.markdown));
    if (!block) return { error: "no_recipe" };
    const r = parseRecipe(block);
    if (!r.ok) return { ok: false, reason: r.reason };
    const { times, scope, changes, notify } = r.recipe;
    return { ok: true, times, scope, changes, notify };
  }
  if (input.area === "recipe-runs" && input.op === "hash") {
    const block = findRecipe(str(input.markdown));
    return { hash: block ? approvalHash(block) : null };
  }
  if (input.area === "recipe-runs" && input.op === "check") {
    const block = findRecipe(str(input.recipe));
    if (!block) return { error: "no_recipe" };
    const parsed = parseRecipe(block);
    if (!parsed.ok) return { error: "invalid_recipe" };
    const action = readAction(input.action);
    if (!action) return { error: "invalid_action" };
    const created = typeof input.created === "number" ? input.created : 0;
    return checkRunAction(runPolicy(parsed.recipe), str(input.document), action, created);
  }
  if (input.area === "recipe-due" && input.op === "due") {
    const block = findRecipe(str(input.recipe));
    if (!block) return { error: "no_recipe" };
    const parsed = parseRecipe(block);
    if (!parsed.ok) return { error: "invalid_recipe" };
    const approved = time(input.approved);
    const now = time(input.now);
    const lastRun = input.last_run === null || input.last_run === undefined ? null : time(input.last_run);
    if (!approved || !now || (input.last_run !== null && input.last_run !== undefined && !lastRun)) return { error: "invalid_time" };
    const r = dueAt(parsed.recipe, { approved, lastRun, now });
    return { due: r.due, for: r.for ? iso(r.for) : null, next: iso(r.next) };
  }
  return UNSUPPORTED;
}

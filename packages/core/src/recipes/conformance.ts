// SPDX-License-Identifier: MIT
/**
 * Conformance handler for the recipe areas: `recipe-blocks` (op `strip`),
 * `recipe-schedules` (op `parse`) and `recipe-runs` (ops `hash` and `check`).
 * See conformance/README.md and conformance/cases/recipe-runs/README.md.
 */
import { UNSUPPORTED, type CaseInput } from "../conformance/protocol.js";
import type { RunAction } from "../types.js";
import { approvalHash, checkRunAction, findRecipe, parseRecipe, runPolicy, stripRecipes } from "./index.js";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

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
  return UNSUPPORTED;
}

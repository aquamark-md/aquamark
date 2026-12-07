// SPDX-License-Identifier: MIT
/**
 * A document's recipe, its approval, when it is next due and how its last
 * run ended, from the same approval and run records the command keeps, by
 * calling the command's own operations. The app never runs a recipe.
 */
import { dueRecipes, openWorkspace, readRuns, recipeStatus, approveRecipe, type DueInfo, type RecipeInfo, type RunRecord } from "@aquamark/cli/ops";
import { StorageError } from "../storage/types.js";
import { isMarkdownName } from "../shared/policy.js";
import type { NodeStorage } from "./node-storage.js";

export interface RecipeState {
  info: RecipeInfo;
  due: DueInfo | null;
  /** The latest run record of this block, whatever its outcome. */
  last: Pick<RunRecord, "start" | "end" | "outcome" | "reason" | "violation"> | null;
}

/** The document's tree path, after checking it is a Markdown document inside the folder. */
async function documentPath(storage: NodeStorage, p: string): Promise<string> {
  const real = await storage.realFile(p);
  if (!real || !isMarkdownName(p)) throw new StorageError("not_found", "no such document");
  return p.split("/").filter((s) => s !== "" && s !== ".").join("/");
}

export async function recipeState(storage: NodeStorage, configDir: string, p: string): Promise<RecipeState> {
  const doc = await documentPath(storage, p);
  const ws = await openWorkspace(storage.root, { configDir });
  const info = await recipeStatus(ws, { doc });
  if (info.status === "none" || info.status === "invalid") return { info, due: null, last: null };
  const due = (await dueRecipes(ws, { paths: [doc] })).recipes.find((r) => r.doc === doc) ?? null;
  let last: RecipeState["last"] = null;
  for (const r of await readRuns(ws)) {
    if (r.root !== ws.root || r.document !== doc || r.hash !== info.hash) continue;
    if (!last || Date.parse(r.start) > Date.parse(last.start)) last = { start: r.start, end: r.end, outcome: r.outcome, reason: r.reason, violation: r.violation };
  }
  return { info, due, last };
}

export async function approve(storage: NodeStorage, configDir: string, p: string, name: string): Promise<RecipeState> {
  const doc = await documentPath(storage, p);
  const ws = await openWorkspace(storage.root, { configDir });
  await approveRecipe(ws, { doc, actor: { name } });
  return recipeState(storage, configDir, doc);
}

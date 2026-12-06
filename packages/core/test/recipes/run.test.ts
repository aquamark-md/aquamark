// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { checkRunAction, findRecipe, parseRecipe, runPolicy } from "../../src/recipes/index.js";
import type { Recipe, RunAction, RunPolicy } from "../../src/types.js";

const recipe = (extra: string): Recipe => {
  const r = parseRecipe(findRecipe(`\`\`\`mica-recipe\nevery: day\nby: 09:00\n${extra}---\nRefresh the table.\n\`\`\`\n`)!);
  if (!r.ok) throw new Error(r.reason);
  return r.recipe;
};
const DOC = "teams/orbit/status.md";
const decide = (policy: RunPolicy, action: RunAction, created = 0, doc = DOC): string => {
  const d = checkRunAction(policy, doc, action, created);
  return d.allowed ? "allowed" : d.reason;
};
const edit = (path: string, asSuggestion = false): RunAction => ({ type: "edit", path, asSuggestion });

describe("runPolicy", () => {
  it("derives the limits from the recipe", () => {
    expect(runPolicy(recipe(""))).toEqual({ scope: "doc", changes: "edit", maxCreated: 0, notify: [] });
    expect(runPolicy(recipe("scope: folder\nchanges: suggest\nnotify: me\n"))).toEqual({
      scope: "folder",
      changes: "suggest",
      maxCreated: 3,
      notify: ["me"],
    });
  });
});

describe("checkRunAction", () => {
  const doc = runPolicy(recipe(""));
  const folder = runPolicy(recipe("scope: folder\n"));
  const suggest = runPolicy(recipe("scope: folder\nchanges: suggest\n"));
  const notify = runPolicy(recipe("notify: me, Kai.Moreno@example.org\n"));

  it("keeps scope doc to the document itself", () => {
    expect(decide(doc, edit(DOC))).toBe("allowed");
    expect(decide(doc, edit("/teams/./orbit//status.md"))).toBe("allowed");
    expect(decide(doc, edit("teams/orbit/plan.md"))).toBe("outside_scope");
    expect(decide(doc, { type: "create", path: "teams/orbit/new.md" })).toBe("outside_scope");
  });

  it("lets scope folder reach the folder and the folders directly inside it", () => {
    expect(decide(folder, edit("teams/orbit/plan.md"))).toBe("allowed");
    expect(decide(folder, edit("teams/orbit/notes/a.md"))).toBe("allowed");
    expect(decide(folder, edit("teams/orbit/notes/old/a.md"))).toBe("outside_scope");
    expect(decide(folder, edit("teams/a.md"))).toBe("outside_scope");
    expect(decide(folder, edit("teams/comet/a.md"))).toBe("outside_scope");
    expect(decide(folder, edit("teams/orbit/notes/../plan.md"))).toBe("allowed");
    expect(decide(folder, edit("../teams/orbit/plan.md"))).toBe("outside_scope");
    expect(decide(folder, edit(""))).toBe("outside_scope");
    expect(decide(folder, edit("a.md"), 0, "status.md")).toBe("allowed");
    expect(decide(folder, edit("sub/a.md"), 0, "status.md")).toBe("allowed");
    expect(decide(folder, edit("sub/deeper/a.md"), 0, "status.md")).toBe("outside_scope");
  });

  it("creates at most 3 documents per run", () => {
    const create: RunAction = { type: "create", path: "teams/orbit/summary.md" };
    expect(decide(folder, create, 0)).toBe("allowed");
    expect(decide(folder, create, 2)).toBe("allowed");
    expect(decide(folder, create, 3)).toBe("create_limit");
    expect(decide(folder, { type: "create", path: "teams/orbit/notes/x.md" }, 1)).toBe("allowed");
    expect(decide(folder, { type: "create", path: "teams/x.md" }, 0)).toBe("outside_scope");
  });

  it("refuses direct edits and creates under changes: suggest", () => {
    expect(decide(suggest, edit(DOC, false))).toBe("direct_edit_in_suggest_mode");
    expect(decide(suggest, edit(DOC, true))).toBe("allowed");
    expect(decide(suggest, { type: "create", path: "teams/orbit/x.md" })).toBe("direct_edit_in_suggest_mode");
    expect(decide(suggest, edit("elsewhere/x.md", true))).toBe("outside_scope");
  });

  it("never moves, renames, deletes, shares or touches a recipe block", () => {
    for (const type of ["move", "rename", "delete", "share"] as const) {
      expect(decide(folder, { type, path: DOC })).toBe("forbidden_action");
    }
    expect(decide(folder, { type: "change_recipe", path: DOC })).toBe("recipe_change");
    expect(decide(folder, { type: "change_recipe", path: "teams/orbit/plan.md" })).toBe("recipe_change");
  });

  it("contacts only those notify names", () => {
    expect(decide(notify, { type: "notify", to: "me" })).toBe("allowed");
    expect(decide(notify, { type: "notify", to: " KAI.MORENO@example.org " })).toBe("allowed");
    expect(decide(notify, { type: "notify", to: "ines.ward@example.org" })).toBe("notify_not_named");
    expect(decide(doc, { type: "notify", to: "me" })).toBe("notify_not_named");
  });

  it("refuses an action type it does not know", () => {
    expect(decide(folder, { type: "publish", path: DOC } as unknown as RunAction)).toBe("forbidden_action");
  });
});

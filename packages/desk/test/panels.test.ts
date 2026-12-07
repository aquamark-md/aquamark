// SPDX-License-Identifier: MIT
import { recipes, type Recipe } from "@aquamark/core";
import { describe, expect, it } from "vitest";
import { isWarning, problemWords, runCheck } from "../src/app/problems.js";
import { listWords, outcomeWords, powersWords, reasonWords, scheduleWords } from "../src/app/recipe-words.js";
import { fileStore } from "../src/storage/file-store.js";
import { handleStorage } from "../src/storage/handle.js";
import { fakeRoot, seedFake } from "./fake-handles.js";

function recipe(header: string): Recipe {
  const block = recipes.findRecipe(`\`\`\`mica-recipe\n${header}\n---\nSummarise the week.\n\`\`\`\n`);
  const parsed = block && recipes.parseRecipe(block);
  if (!parsed?.ok) throw new Error(`does not parse: ${parsed ? parsed.reason : "no block"}`);
  return parsed.recipe;
}

describe("a recipe in words", () => {
  it("says when it runs", () => {
    expect(scheduleWords(recipe("every: weekday\nby: 09:00"))).toBe("Every weekday (Monday to Friday), at 09:00 (UTC).");
    expect(scheduleWords(recipe("every: mon wed\nby: 09:00, 17:30\ntimezone: Europe/Lisbon"))).toBe("Every Monday and Wednesday, at 09:00 and 17:30 (Europe/Lisbon time).");
    expect(scheduleWords(recipe("every: day\nby: hourly"))).toBe("Every day, every hour, on the hour (UTC).");
    expect(scheduleWords(recipe("every: day\nby: hourly 09:00-12:00"))).toMatch(/^Every day, every hour from 09:00 to 1[12]:00 \(UTC\)\.$/);
    expect(scheduleWords(recipe("every: month-day 1\nby: 08:00"))).toBe("On the 1st of every month, at 08:00 (UTC).");
    expect(scheduleWords(recipe("every: month-day 22\nby: 08:00"))).toBe("On the 22nd of every month, at 08:00 (UTC).");
    expect(scheduleWords(recipe("every: month-day 13\nby: 08:00"))).toBe("On the 13th of every month, at 08:00 (UTC).");
  });

  it("says what a run may do, counting the people it may notify without naming them", () => {
    expect(powersWords(recipe("every: day\nby: 09:00"))).toEqual(["It may change only this document.", "It changes the text directly."]);
    const r = recipe("every: day\nby: 09:00\nscope: folder\nchanges: suggest\nnotify: me, ana@example.com");
    const words = powersWords(r).join(" ");
    expect(words).toContain("documents in this folder");
    expect(words).toContain("suggestions");
    expect(words).toContain("notify 2 people");
    expect(words).not.toContain("example.com");
  });

  it("explains refusals and outcomes", () => {
    expect(reasonWords("times_too_close")).toContain("less than an hour apart");
    expect(reasonWords("something_else")).toBe("it breaks a rule of the format");
    expect(outcomeWords("failed", undefined, "time_limit")).toBe("it failed (time limit)");
    expect(outcomeWords("done")).toBe("it ran and made its changes");
    expect(listWords(["a", "b", "c"])).toBe("a, b and c");
  });
});

describe("the Problems panel", () => {
  async function store(files: Record<string, string>) {
    const root = fakeRoot();
    for (const [p, t] of Object.entries(files)) await seedFake(root, p, t);
    return fileStore(handleStorage(root));
  }

  it("runs the command's check over the storage interface", async () => {
    const s = await store({
      "Plan.md": "# Plan\n\nSee [the notes](Notes.md) and [the budget](Budget.md).\n\nAn <!--mica:c:abcdefgh-->open mark.\n",
      "Notes.md": "# Notes\n\n<!--mica:c:q7Lw2RtY9pXa-->Start<!--/mica:c:q7Lw2RtY9pXa--> of a line.\n",
    });
    const all = await runCheck(s, [""]);
    expect(all.documents).toBe(2);
    expect(all.problems.map((p) => [p.file, p.code])).toEqual([
      ["Plan.md", "broken_link"],
      ["Plan.md", "orphan_marker"],
    ]);
    expect(all.warnings.map((w) => [w.file, w.code])).toEqual([["Notes.md", "unguarded_marker"]]);
    const one = await runCheck(s, ["Notes.md"]);
    expect(one.documents).toBe(1);
    expect(one.problems).toEqual([]);
  });

  it("describes each finding in words, without content", async () => {
    const s = await store({ "Plan.md": "# Plan\n\nSecret words [x](Gone.md).\n" });
    const [p] = (await runCheck(s, [""])).problems;
    expect(problemWords(p!)).toBe("A link leads to a file that is not there.");
    expect(problemWords(p!)).not.toContain("Secret");
    expect(isWarning(p!)).toBe(false);
    expect(problemWords({ file: "a.md", line: 1, code: "unguarded_marker", detail: null })).toMatch(/guard/);
    expect(problemWords({ file: "a.md", line: 1, code: "recipe_invalid", detail: "bad_every" })).toBe("The recipe block does not follow the format (bad every).");
  });
});

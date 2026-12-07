// SPDX-License-Identifier: MIT
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { recipes } from "@aquamark/core";
import { describe, expect, it } from "vitest";
import { runCheck } from "../src/app/problems.js";
import { loadThreads } from "../src/app/review.js";
import { copySample, sampleFiles } from "../src/app/sample.js";
import { fileStore } from "../src/storage/file-store.js";
import { handleStorage } from "../src/storage/handle.js";
import { isStorageError } from "../src/storage/types.js";
import { fakeRoot } from "./fake-handles.js";

async function loaded() {
  const storage = handleStorage(fakeRoot("sample"));
  await copySample(storage);
  return { storage, store: fileStore(storage) };
}

describe("the sample folder", () => {
  it("is exactly what its script makes", async () => {
    const script = fileURLToPath(new URL("../scripts/make-sample.mjs", import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, [script, "--check"]);
    expect(stdout).toBe("sample: ok (8 files)\n");
  });

  it("is bundled whole, sidecars included", () => {
    expect(Object.keys(sampleFiles()).sort()).toEqual([
      ".mica/launch-plan/comments/comments.jsonl",
      ".mica/launch-plan/manifest.json",
      "Launch plan.md",
      "Meetings/.mica/kickoff/comments/comments.jsonl",
      "Meetings/.mica/kickoff/manifest.json",
      "Meetings/Kickoff.md",
      "Weekly summary.md",
      "Welcome.md",
    ]);
  });

  it("holds an open thread, a resolved thread and a replacement waiting for a decision", async () => {
    const { store } = await loaded();
    const launch = await loadThreads(store, "Launch plan.md", (await store.readText("Launch plan.md")) ?? "");
    const kickoff = await loadThreads(store, "Meetings/Kickoff.md", (await store.readText("Meetings/Kickoff.md")) ?? "");
    const open = launch.threads.filter((t) => t.status === "open");
    expect(open.map((t) => t.shape).sort()).toEqual(["comment", "replace"]);
    expect(open.find((t) => t.shape === "comment")?.comments).toHaveLength(2);
    expect(open.find((t) => t.shape === "replace")?.decision).toBeNull();
    expect(kickoff.threads.map((t) => [t.shape, t.status])).toEqual([["comment", "resolved"]]);
    const names = new Set([...launch.threads, ...kickoff.threads].flatMap((t) => t.comments.map((c) => c.actor.name)));
    expect([...names].sort()).toEqual(["Ines Okafor", "Priya Raman", "Tomas Lind"]);
  });

  it("holds a recipe that parses, and exactly one problem: a broken link", async () => {
    const { store } = await loaded();
    const block = recipes.findRecipe((await store.readText("Weekly summary.md")) ?? "");
    expect(block && recipes.parseRecipe(block).ok).toBe(true);
    const result = await runCheck(store, [""]);
    expect(result.documents).toBe(4);
    expect(result.problems.map((p) => [p.file, p.code])).toEqual([["Launch plan.md", "broken_link"]]);
    expect(result.warnings).toEqual([]);
  });

  it("is never copied over existing files", async () => {
    const { storage } = await loaded();
    await expect(copySample(storage)).rejects.toSatisfy((err: unknown) => isStorageError(err, "changed"));
  });
});

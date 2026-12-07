// SPDX-License-Identifier: MIT
import { review, threads } from "@aquamark/core";
import { describe, expect, it } from "vitest";
import { imageType, mayRead, mayWrite, sizeLimit, versionOf } from "../src/shared/policy.js";
import { fileStore } from "../src/storage/file-store.js";
import { handleStorage } from "../src/storage/handle.js";
import { fakeRoot, seedFake } from "./fake-handles.js";

describe("write policy", () => {
  it("allows Markdown documents and sidecar files only", () => {
    expect(mayWrite("Launch.md")).toBe(true);
    expect(mayWrite("a/b/Notes.MD")).toBe(true);
    expect(mayWrite("a/.mica/key/manifest.json")).toBe(true);
    expect(mayWrite(".mica/key/comments/comments (copy 2).jsonl")).toBe(true);
    expect(mayWrite("Page.mdx")).toBe(false);
    expect(mayWrite("notes.txt")).toBe(false);
    expect(mayWrite(".mica/key")).toBe(false);
    expect(mayWrite(".git/x.md")).toBe(false);
    expect(mayWrite("a/.mica/k/.mica/x/y")).toBe(false);
    expect(mayWrite("")).toBe(false);
  });
  it("reads nothing in hidden folders except .mica", () => {
    expect(mayRead("a/.mica/k/manifest.json")).toBe(true);
    expect(mayRead(".env")).toBe(false);
    expect(mayRead("a/.git/config")).toBe(false);
  });
  it("bounds sizes by kind of file", () => {
    expect(sizeLimit("a/.mica/k/comments/comments.jsonl")).toBe(2 * 1024 * 1024);
    expect(sizeLimit("a/.mica/k/manifest.json")).toBe(64 * 1024);
    expect(sizeLimit("Doc.md")).toBe(4 * 1024 * 1024);
    expect(sizeLimit("img/a.PNG")).toBe(10 * 1024 * 1024);
  });
  it("knows image types", () => {
    expect(imageType("a.JPG")).toBe("image/jpeg");
    expect(imageType("a.html")).toBeNull();
  });
  it("versions are SHA-256 of the bytes", async () => {
    expect(await versionOf(new Uint8Array())).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  });
});

describe("core runs on the app's storage", () => {
  it("adds a comment, replies and resolves through core's review actions", async () => {
    const root = fakeRoot();
    await seedFake(root, "notes/Launch.md", "The launch moves to the second week of May.\n");
    const storage = handleStorage(root);
    const store = fileStore(storage);
    const text = (await store.readText("notes/Launch.md"))!;
    const start = text.indexOf("the second week of May");
    const env = { store, conflictCopies: "ignore" as const };
    const actor = { name: "Ines Okafor" };
    const made = await review.addComment(env, { path: "notes/Launch.md", text }, actor, { start, end: start + 22 }, "Does this still hold?");
    const after = (await store.readText("notes/Launch.md"))!;
    expect(after).toContain(`<!--mica:c:${made.thread}-->the second week of May<!--/mica:c:${made.thread}-->`);
    await review.reply(env, { path: "notes/Launch.md", text: after }, { name: "Tomas Reyes" }, made.thread, "Yes.");
    await review.resolve(env, { path: "notes/Launch.md", text: after }, actor, made.thread);
    const lookup = await threads.findSidecar(store, "notes/Launch.md");
    expect(lookup.status).toBe("found");
    if (lookup.status !== "found") return;
    const folded = await threads.readThreads(store, lookup.sidecar);
    expect(folded.threads[0]?.comments.map((c) => c.actor.name)).toEqual(["Ines Okafor", "Tomas Reyes"]);
    expect(folded.threads[0]?.status).toBe("resolved");
  });
});

// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { AquaMarkError } from "@aquamark/core";
import { adapterStore, entryName, withDocument } from "../src/store";
import { fakeAdapter, fakeNormalize } from "./fake-adapter";

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof AquaMarkError) return err.code;
    throw err;
  }
  return "no error";
}

describe("adapterStore", () => {
  it("reads, sizes and lists, giving names where the adapter gives full paths", async () => {
    const a = fakeAdapter({ "notes/Plan.md": "Fair: 40 €\n", "notes/.mica/key000000001/manifest.json": "{}" });
    const s = adapterStore(a, fakeNormalize);
    expect(await s.readText("notes/Plan.md")).toBe("Fair: 40 €\n");
    expect(await s.size("notes/Plan.md")).toBe(13);
    expect(await s.readText("notes/Gone.md")).toBeNull();
    expect(await s.size("notes")).toBeNull();
    expect(await s.list("notes")).toEqual([".mica", "Plan.md"]);
    expect(await s.list("notes/.mica")).toEqual(["key000000001"]);
    expect(await s.list("")).toEqual(["notes"]);
    expect(await s.list("notes/Plan.md")).toBeNull();
    expect(await s.list("missing")).toBeNull();
    expect(await s.isDirectory("notes/.mica")).toBe(true);
    expect(await s.isDirectory("notes/Plan.md")).toBe(false);
    expect(await s.isDirectory("")).toBe(true);
    expect(entryName("a/b/c")).toBe("c");
    expect(entryName("c")).toBe("c");
    expect(entryName("a/b/")).toBe("b");
  });

  it("makes parent folders one level at a time, and appends by writing a missing file", async () => {
    const a = fakeAdapter({});
    const s = adapterStore(a, fakeNormalize);
    await s.appendText("notes/.mica/key000000001/comments/comments.jsonl", "one\n");
    await s.appendText("notes/.mica/key000000001/comments/comments.jsonl", "two\n");
    expect(a.files.get("notes/.mica/key000000001/comments/comments.jsonl")).toBe("one\ntwo\n");
    await s.writeText("notes/.mica/key000000001/manifest.json", "{}\n");
    expect([...a.folders].sort()).toEqual(["/", "notes", "notes/.mica", "notes/.mica/key000000001", "notes/.mica/key000000001/comments"]);
    expect(await codeOf(s.writeText("notes/.mica", "x"))).toBe("is_directory");
  });

  it("normalizes every path it hands the adapter and refuses one that climbs above the root", async () => {
    const a = fakeAdapter({ "notes/Plan.md": "x" });
    const s = adapterStore(a, fakeNormalize);
    expect(await s.readText("notes//./Plan.md")).toBe("x");
    expect(await s.readText("notes/sub/../Plan.md")).toBe("x");
    expect(await codeOf(s.readText("../outside.md"))).toBe("outside");
    expect(await codeOf(s.readText("notes/../../outside.md"))).toBe("outside");
    expect(await codeOf(s.writeText("/etc/hosts", "x"))).toBe("outside");
    expect(await codeOf(s.writeText("notes\\Plan.md", "x"))).toBe("invalid_path");
    expect(await codeOf(s.rename("notes/Plan.md", "../Plan.md"))).toBe("outside");
    for (const p of a.seen) expect(p).toBe(fakeNormalize(p));
  });

  it("renames files and folders, refusing an existing destination", async () => {
    const a = fakeAdapter({ "a/.mica/k1/manifest.json": "{}", "b/x.md": "x" });
    const s = adapterStore(a, fakeNormalize);
    await s.rename("a/.mica/k1", "b/.mica/k1");
    expect(a.files.get("b/.mica/k1/manifest.json")).toBe("{}");
    expect(await s.isDirectory("a/.mica/k1")).toBe(false);
    expect(await codeOf(s.rename("b/x.md", "b/.mica/k1"))).toBe("exists");
    expect(await codeOf(s.rename("b/missing", "b/y"))).toBe("not_found");
    expect(await codeOf(s.rename("b/.mica", "b/.mica/inner"))).toBe("invalid_path");
  });

  it("withDocument reads one note from the editor's text", async () => {
    const a = fakeAdapter({ "n.md": "on disk" });
    const s = withDocument(adapterStore(a, fakeNormalize), "n.md", () => "in the editor ✓");
    expect(await s.readText("./n.md")).toBe("in the editor ✓");
    expect(await s.size("n.md")).toBe(17);
    expect(await s.isDirectory("n.md")).toBe(false);
  });
});

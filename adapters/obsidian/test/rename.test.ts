// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { followRename } from "../src/rename";
import { adapterStore } from "../src/store";
import { fakeAdapter, fakeNormalize } from "./fake-adapter";

const KEY = "k3J9qzPl2Xa1";
const TOKEN = "Vb7RwQe40mTz";
const TEXT = `Opens in <!--mica:c:${TOKEN}-->April<!--/mica:c:${TOKEN}-->.\n`;
const LINES = JSON.stringify({ id: "aaaaaaaaaa01", thread: TOKEN, kind: "comment", ts: "2026-11-01T10:00:00Z", actor: { name: "Tomas Reyes" }, body: "Sure?" }) + "\n";

function manifest(document: string, key = KEY): string {
  return JSON.stringify({ aquamark: "0.1", key, document, note: "kept" }, null, 2) + "\n";
}

/** The app has already moved the note from `from` to `to`; the sidecar is still beside `from`. */
function moved(from: string, to: string, extra: Record<string, string> = {}, document = from.slice(from.lastIndexOf("/") + 1)) {
  const folder = from.slice(0, from.lastIndexOf("/"));
  const a = fakeAdapter({
    [to]: TEXT,
    [`${folder}/.mica/${KEY}/manifest.json`]: manifest(document),
    [`${folder}/.mica/${KEY}/comments/comments.jsonl`]: LINES,
    ...extra,
  });
  return { a, s: adapterStore(a, fakeNormalize) };
}

describe("followRename", () => {
  it("renamed in the same folder: repairs the manifest, keeping unknown keys", async () => {
    const { a, s } = moved("notes/Plan.md", "notes/Plan v2.md");
    expect(await followRename(s, "notes/Plan.md", "notes/Plan v2.md", TEXT)).toEqual({ status: "renamed", sidecar: `notes/.mica/${KEY}` });
    expect(JSON.parse(a.files.get(`notes/.mica/${KEY}/manifest.json`) as string)).toEqual({ aquamark: "0.1", key: KEY, document: "Plan v2.md", note: "kept" });
    expect(a.files.get(`notes/.mica/${KEY}/comments/comments.jsonl`)).toBe(LINES);
  });

  it("moved to another folder: moves the sidecar and leaves the manifest as it was", async () => {
    const { a, s } = moved("notes/Plan.md", "archive/2026/Plan.md");
    const before = a.files.get(`notes/.mica/${KEY}/manifest.json`);
    expect(await followRename(s, "notes/Plan.md", "archive/2026/Plan.md", TEXT)).toEqual({
      status: "moved",
      from: `notes/.mica/${KEY}`,
      sidecar: `archive/2026/.mica/${KEY}`,
    });
    expect(a.files.get(`archive/2026/.mica/${KEY}/manifest.json`)).toBe(before);
    expect(a.files.get(`archive/2026/.mica/${KEY}/comments/comments.jsonl`)).toBe(LINES);
    expect([...a.files.keys()].some((p) => p.startsWith("notes/.mica/"))).toBe(false);
  });

  it("moved and renamed at once: moves the sidecar, then repairs the manifest", async () => {
    const { a, s } = moved("notes/Plan.md", "Fair.md");
    expect((await followRename(s, "notes/Plan.md", "Fair.md", TEXT)).status).toBe("moved");
    expect(JSON.parse(a.files.get(`.mica/${KEY}/manifest.json`) as string)).toMatchObject({ document: "Fair.md", note: "kept" });
  });

  it("refuses a move onto an existing sidecar with the same key, changing nothing", async () => {
    const { a, s } = moved("notes/Plan.md", "archive/Plan.md", { [`archive/.mica/${KEY}/manifest.json`]: manifest("Other.md") });
    const before = a.snapshot();
    expect(await followRename(s, "notes/Plan.md", "archive/Plan.md", TEXT)).toEqual({
      status: "collision",
      sidecar: `notes/.mica/${KEY}`,
      target: `archive/.mica/${KEY}`,
    });
    expect(a.snapshot()).toEqual(before);
  });

  it("finds the sidecar by token when no manifest names the old name, and repairs it", async () => {
    const { a, s } = moved("notes/Plan.md", "archive/Plan.md", {}, "Gone.md");
    expect((await followRename(s, "notes/Plan.md", "archive/Plan.md", TEXT)).status).toBe("moved");
    expect(JSON.parse(a.files.get(`archive/.mica/${KEY}/manifest.json`) as string)).toMatchObject({ document: "Plan.md" });
  });

  it("does nothing when two sidecars qualify, or none does", async () => {
    const other = "second-key";
    const { a, s } = moved("notes/Plan.md", "archive/Plan.md", { [`notes/.mica/${other}/manifest.json`]: manifest("Plan.md", other) });
    const before = a.snapshot();
    expect(await followRename(s, "notes/Plan.md", "archive/Plan.md", TEXT)).toEqual({ status: "ambiguous_sidecar", candidates: 2 });
    expect(a.snapshot()).toEqual(before);
    const bare = fakeAdapter({ "b/Plan.md": "No markers.\n" });
    expect(await followRename(adapterStore(bare, fakeNormalize), "a/Plan.md", "b/Plan.md", "No markers.\n")).toEqual({ status: "none" });
    expect(await followRename(s, "x.md", "x.md", TEXT)).toEqual({ status: "skipped" });
  });

  it("leaves another note's sidecar alone", async () => {
    const { a, s } = moved("notes/Plan.md", "archive/Plan.md", {}, "Budget.md");
    a.files.set("notes/Budget.md", "Budget.\n");
    const before = a.snapshot();
    expect(await followRename(s, "notes/Plan.md", "archive/Plan.md", TEXT)).toEqual({ status: "none" });
    expect(a.snapshot()).toEqual(before);
  });
});

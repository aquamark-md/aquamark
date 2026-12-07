// SPDX-License-Identifier: MIT
/** The helpers for hosts: following a document that already moved, a document read from an editor, and conflict copies. */
import { describe, expect, it } from "vitest";
import { AquaMarkError, type FileStore, type SidecarRef } from "../../src/index.js";
import {
  conflictCopies,
  followDocument,
  memoryStore,
  mergeConflictCopies,
  readMergedThreads,
  readThreads,
  sidecarPaths,
  withDocument,
} from "../../src/threads/index.js";

const KEY = "k3J9qzPl2Xa1";
const TOKEN = "Vb7RwQe40mTz";
const TEXT = `Opens in <!--mica:c:${TOKEN}-->April<!--/mica:c:${TOKEN}-->.\n`;

function line(id: string, kind: string, ts: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ id, thread: TOKEN, kind, ts, actor: { name: "Tomas Reyes" }, ...extra });
}

const LINES = line("aaaaaaaaaa01", "comment", "2026-11-01T10:00:00Z", { body: "Sure?" }) + "\n";

function manifest(document: string, key = KEY): string {
  return JSON.stringify({ aquamark: "0.1", key, document, note: "kept" }, null, 2) + "\n";
}

/** The document has already moved from `from` to `to`; the sidecar is still beside `from`. */
function moved(from: string, to: string, extra: Record<string, string> = {}, document = from.slice(from.lastIndexOf("/") + 1)) {
  const folder = from.slice(0, from.lastIndexOf("/"));
  return memoryStore({
    [to]: TEXT,
    [`${folder}/.mica/${KEY}/manifest.json`]: manifest(document),
    [`${folder}/.mica/${KEY}/comments/comments.jsonl`]: LINES,
    ...extra,
  });
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    return err instanceof AquaMarkError ? err.code : "other";
  }
  return "none";
}

describe("followDocument", () => {
  it("renamed in the same folder: repairs the manifest, keeping unknown keys", async () => {
    const s = moved("notes/Plan.md", "notes/Plan v2.md");
    expect(await followDocument(s, "notes/Plan.md", "notes/Plan v2.md", TEXT)).toEqual({ status: "renamed", sidecar: `notes/.mica/${KEY}` });
    const files = s.files();
    expect(JSON.parse(files[`notes/.mica/${KEY}/manifest.json`] as string)).toEqual({ aquamark: "0.1", key: KEY, document: "Plan v2.md", note: "kept" });
    expect(files[`notes/.mica/${KEY}/comments/comments.jsonl`]).toBe(LINES);
  });

  it("moved to another folder: moves the sidecar and leaves the manifest as it was", async () => {
    const s = moved("notes/Plan.md", "archive/2026/Plan.md");
    const before = s.files()[`notes/.mica/${KEY}/manifest.json`];
    expect(await followDocument(s, "notes/Plan.md", "archive/2026/Plan.md", TEXT)).toEqual({
      status: "moved",
      from: `notes/.mica/${KEY}`,
      sidecar: `archive/2026/.mica/${KEY}`,
    });
    const files = s.files();
    expect(files[`archive/2026/.mica/${KEY}/manifest.json`]).toBe(before);
    expect(files[`archive/2026/.mica/${KEY}/comments/comments.jsonl`]).toBe(LINES);
    expect(Object.keys(files).some((p) => p.startsWith("notes/.mica/"))).toBe(false);
  });

  it("moved and renamed at once: moves the sidecar, then repairs the manifest", async () => {
    const s = moved("notes/Plan.md", "Fair.md");
    expect(await followDocument(s, "notes/Plan.md", "Fair.md", TEXT)).toEqual({ status: "moved", from: `notes/.mica/${KEY}`, sidecar: `.mica/${KEY}` });
    expect(JSON.parse(s.files()[`.mica/${KEY}/manifest.json`] as string)).toMatchObject({ document: "Fair.md", note: "kept" });
  });

  it("finds the sidecar by token when no manifest names the old name, and repairs it after the move", async () => {
    const s = moved("notes/Plan.md", "archive/Plan.md", {}, "Gone.md");
    expect(await followDocument(s, "notes/Plan.md", "archive/Plan.md", TEXT)).toMatchObject({ status: "moved" });
    expect(JSON.parse(s.files()[`archive/.mica/${KEY}/manifest.json`] as string)).toMatchObject({ document: "Plan.md", key: KEY });
  });

  it("without text, reads the document at its new path to match tokens", async () => {
    const s = moved("notes/Plan.md", "archive/Plan.md", {}, "Gone.md");
    expect(await followDocument(s, "notes/Plan.md", "archive/Plan.md")).toMatchObject({ status: "moved" });
    const none = moved("notes/Plan.md", "archive/Plan.md", {}, "Gone.md");
    expect(await followDocument(none, "notes/Plan.md", "archive/Plan.md", "No markers.\n")).toEqual({ status: "none" });
  });

  it("refuses a collision in the new folder and changes nothing", async () => {
    const other = { [`archive/.mica/${KEY}/manifest.json`]: manifest("Other.md") };
    const s = moved("notes/Plan.md", "archive/Plan.md", other);
    const before = s.files();
    expect(await followDocument(s, "notes/Plan.md", "archive/Plan.md", TEXT)).toEqual({
      status: "collision",
      sidecar: `notes/.mica/${KEY}`,
      target: `archive/.mica/${KEY}`,
    });
    expect(s.files()).toEqual(before);
  });

  it("reports an ambiguous sidecar and changes nothing", async () => {
    const twin = { [`notes/.mica/zzzzzzzzzzzz/manifest.json`]: manifest("Plan.md", "zzzzzzzzzzzz") };
    const s = moved("notes/Plan.md", "archive/Plan.md", twin);
    const before = s.files();
    expect(await followDocument(s, "notes/Plan.md", "archive/Plan.md", TEXT)).toEqual({ status: "ambiguous_sidecar", candidates: 2 });
    expect(s.files()).toEqual(before);
  });

  it("does nothing for a document with no sidecar, or the same path", async () => {
    const s = memoryStore({ "notes/New.md": "Text.\n" });
    expect(await followDocument(s, "notes/Old.md", "notes/New.md", "Text.\n")).toEqual({ status: "none" });
    expect(await followDocument(s, "notes/New.md", "./notes/New.md")).toEqual({ status: "skipped" });
    expect(s.files()).toEqual({ "notes/New.md": "Text.\n" });
  });

  it("refuses a path outside the tree", async () => {
    expect(await codeOf(followDocument(memoryStore(), "../Plan.md", "Plan.md", TEXT))).toBe("outside");
  });
});

describe("withDocument", () => {
  it("reads one document from the given text and passes everything else through", async () => {
    const base = memoryStore({ "n.md": "on disk", "m.md": "other" });
    let text: string | null = "in the editor ✓";
    const s = withDocument(base, "n.md", () => text);
    expect(await s.readText("./n.md")).toBe("in the editor ✓");
    expect(await s.size("n.md")).toBe(17);
    expect(await s.isDirectory("n.md")).toBe(false);
    expect(await s.readText("m.md")).toBe("other");
    text = null;
    expect(await s.readText("n.md")).toBeNull();
    expect(await s.size("n.md")).toBeNull();
    await s.writeText("n.md", "saved");
    expect(base.files()["n.md"]).toBe("saved");
  });
});

describe("conflict copies (spec 8.3)", () => {
  const SIDECAR: SidecarRef = sidecarPaths("notes/Plan.md", KEY);
  const COPY = `notes/.mica/${KEY}/comments/comments (copy 2).jsonl`;
  const A = line("aaaaaaaaaa01", "comment", "2026-11-01T10:00:00Z", { body: "Which hall?" });
  const B = line("bbbbbbbbbb02", "anchor", "2026-11-01T09:59:59Z", { quote: "April", heading: "", shape: "comment" });
  const C = line("cccccccccc03", "comment", "2026-11-01T10:00:03Z", { body: "Hall A." });
  const D = line("dddddddddd04", "resolve", "2026-11-01T10:00:04Z");
  const E = line("eeeeeeeeee05", "comment", "2026-11-01T10:00:02Z", { body: "Hall B?" });
  const ODD = line("ffffffffff06", "vote", "2026-11-01T10:00:05Z");
  const NO_ID = JSON.stringify({ thread: TOKEN, kind: "comment", ts: "2026-11-01T10:00:06Z", actor: { name: "Tomas Reyes" }, body: "x" });
  const BAD_TS = line("gggggggggg07", "comment", "2026-13-01T10:00:00Z", { body: "y" });
  const joined = (lines: string[]): string => lines.map((l) => l + "\n").join("");

  function tree(main: string[], copies: Record<string, string> = {}): FileStore & { files(): Record<string, string> } {
    return memoryStore({
      "notes/Plan.md": TEXT,
      [SIDECAR.manifestPath]: manifest("Plan.md"),
      [SIDECAR.commentsPath]: joined(main),
      ...copies,
    });
  }

  it("lists other comments*.jsonl files in the comments folder, not folders or other names", async () => {
    const dir = `notes/.mica/${KEY}/comments`;
    const s = tree([A], {
      [COPY]: joined([A]),
      [`${dir}/comments-2.jsonl`]: joined([A]),
      [`${dir}/notes.jsonl`]: joined([A]),
      [`${dir}/comments.txt`]: "",
      [`${dir}/comments (dir).jsonl/inner.jsonl`]: "",
    });
    expect(await conflictCopies(s, SIDECAR)).toEqual([COPY, `${dir}/comments-2.jsonl`]);
    expect(await conflictCopies(memoryStore(), SIDECAR)).toEqual([]);
  });

  it("reads the merge without writing", async () => {
    const s = tree([B, A, C], { [COPY]: joined([B, A, E, D, ODD]) });
    const before = s.files();
    const merged = await readMergedThreads(s, SIDECAR);
    expect(merged.copies).toEqual([COPY]);
    expect(merged.folded.threads[0]?.comments.map((c) => c.body)).toEqual(["Which hall?", "Hall B?", "Hall A."]);
    expect(merged.folded.threads[0]?.status).toBe("resolved");
    expect(merged.folded.unknown).toBe(1);
    expect(s.files()).toEqual(before);
  });

  it("reads comments.jsonl alone when there is no copy, as readThreads does", async () => {
    const s = tree([B, A, C]);
    expect((await readMergedThreads(s, SIDECAR)).folded).toEqual(await readThreads(s, SIDECAR));
  });

  it("appends the copy's missing lines byte for byte, in merge order, and leaves the copy", async () => {
    const copy = joined([B, A, E, D, ODD, NO_ID, BAD_TS]);
    const s = tree([B, A, C], { [COPY]: copy });
    expect(await mergeConflictCopies(s, SIDECAR)).toBe(3);
    // Existing lines stay first; E, D and ODD follow in ts order; lines without an id or a valid ts are dropped.
    expect(s.files()[SIDECAR.commentsPath]).toBe(joined([B, A, C, E, D, ODD]));
    expect(s.files()[COPY]).toBe(copy);
    expect(await mergeConflictCopies(s, SIDECAR)).toBe(0);
    expect(s.files()[SIDECAR.commentsPath]).toBe(joined([B, A, C, E, D, ODD]));
  });

  it("adds a newline before merging into a file whose last line has none", async () => {
    const s = tree([], { [COPY]: joined([A]) });
    await s.writeText(SIDECAR.commentsPath, B);
    expect(await mergeConflictCopies(s, SIDECAR)).toBe(1);
    expect(s.files()[SIDECAR.commentsPath]).toBe(joined([B, A]));
  });

  it("creates comments.jsonl from a copy when it is missing", async () => {
    const s = memoryStore({ [SIDECAR.manifestPath]: manifest("Plan.md"), [COPY]: joined([A, B]) });
    expect(await mergeConflictCopies(s, SIDECAR)).toBe(2);
    expect(s.files()[SIDECAR.commentsPath]).toBe(joined([B, A]));
  });

  it("refuses to read a comments.jsonl over the size bound", async () => {
    const s = tree([A], { [COPY]: joined([C]) });
    await s.writeText(SIDECAR.commentsPath, "x".repeat(2 * 1024 * 1024 + 1));
    expect(await codeOf(readMergedThreads(s, SIDECAR))).toBe("file_too_large");
    expect(await codeOf(mergeConflictCopies(s, SIDECAR))).toBe("file_too_large");
  });

  it("reports not_confirmed when an appended line cannot be read back", async () => {
    const base = tree([A], { [COPY]: joined([C]) });
    const lossy: FileStore = { ...base, appendText: async () => {} };
    expect(await codeOf(mergeConflictCopies(lossy, SIDECAR))).toBe("not_confirmed");
  });
});

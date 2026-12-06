// SPDX-License-Identifier: MIT
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AquaMarkError } from "../../src/index.js";
import { nodeStore } from "../../src/threads/node-store.js";
import { appendLine, ensureSidecar, moveDocument, readThreads } from "../../src/threads/index.js";

let tmp: string;
let root: string;
let outside: string;

beforeEach(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "aquamark-store-")));
  root = path.join(tmp, "root");
  outside = path.join(tmp, "outside");
  fs.mkdirSync(root);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "secret.txt"), "private words");
});

afterEach(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(AquaMarkError);
    expect((err as Error).message).not.toContain("private words");
    return (err as AquaMarkError).code;
  }
  return "no error";
}

describe("nodeStore", () => {
  it("reads, writes, appends, lists and renames inside the root", async () => {
    const store = nodeStore(root);
    expect(await store.readText("a/b.txt")).toBeNull();
    expect(await store.size("a/b.txt")).toBeNull();
    await store.writeText("a/b.txt", "one\n");
    await store.appendText("a/b.txt", "two\n");
    await store.appendText("c/d/e.txt", "new\n");
    expect(await store.readText("a/b.txt")).toBe("one\ntwo\n");
    expect(await store.size("a/b.txt")).toBe(8);
    expect(await store.size("a")).toBeNull();
    expect(await store.list("")).toEqual(["a", "c"]);
    expect(await store.list("nope")).toBeNull();
    expect(await store.isDirectory("c/d")).toBe(true);
    expect(await store.isDirectory("a/b.txt")).toBe(false);
    await store.rename("a", "z/a");
    expect(fs.readFileSync(path.join(root, "z/a/b.txt"), "utf8")).toBe("one\ntwo\n");
    expect(await code(store.rename("c/d/e.txt", "z/a/b.txt"))).toBe("exists");
    expect(await code(store.rename("missing", "x"))).toBe("not_found");
  });

  it("refuses a relative root", () => {
    expect(() => nodeStore("relative/root")).toThrow(expect.objectContaining({ code: "invalid_root" }));
  });

  it("refuses paths that climb above the root", async () => {
    const store = nodeStore(root);
    expect(await code(store.readText("../outside/secret.txt"))).toBe("outside");
    expect(await code(store.writeText("a/../../x.txt", "x"))).toBe("outside");
    expect(await code(store.readText("/etc/hosts"))).toBe("outside");
    expect(fs.existsSync(path.join(tmp, "x.txt"))).toBe(false);
  });

  it("refuses to follow a symbolic link out of the root", async () => {
    fs.symlinkSync(outside, path.join(root, "link-dir"));
    fs.symlinkSync(path.join(outside, "secret.txt"), path.join(root, "link-file"));
    fs.symlinkSync(path.join(outside, "not-there.txt"), path.join(root, "dangling"));
    const store = nodeStore(root);
    expect(await code(store.readText("link-dir/secret.txt"))).toBe("outside");
    expect(await code(store.readText("link-file"))).toBe("outside");
    expect(await code(store.writeText("link-dir/new/deep.txt", "x"))).toBe("outside");
    expect(await code(store.appendText("link-file", "x"))).toBe("outside");
    expect(await code(store.writeText("dangling", "x"))).toBe("outside");
    expect(await code(store.list("link-dir"))).toBe("outside");
    expect(fs.existsSync(path.join(outside, "new"))).toBe(false);
    expect(fs.existsSync(path.join(outside, "not-there.txt"))).toBe(false);
    expect(fs.readFileSync(path.join(outside, "secret.txt"), "utf8")).toBe("private words");
  });

  it("follows a symbolic link that stays inside the root", async () => {
    fs.mkdirSync(path.join(root, "real"));
    fs.writeFileSync(path.join(root, "real/a.txt"), "inside");
    fs.symlinkSync(path.join(root, "real"), path.join(root, "alias"));
    const store = nodeStore(root);
    expect(await store.readText("alias/a.txt")).toBe("inside");
  });

  it("carries a document's threads through a move on disk", async () => {
    fs.writeFileSync(path.join(root, "Notes.md"), "# Notes\n");
    const store = nodeStore(root);
    const ref = await ensureSidecar(store, "Notes.md");
    const line = { id: "cAna000001", thread: "Th1x9Kq2Lm", kind: "comment", ts: "2026-03-14T09:00:00Z", actor: { name: "Ana Lindqvist" }, body: "Hi" };
    expect(await appendLine(store, ref, line)).toMatchObject({ ok: true, attempts: 1 });
    await moveDocument(store, "Notes.md", "archive/Notes.md");
    const moved = await ensureSidecar(store, "archive/Notes.md");
    expect(moved.key).toBe(ref.key);
    expect((await readThreads(store, moved)).threads).toHaveLength(1);
    expect(fs.existsSync(path.join(root, ".mica", ref.key))).toBe(false);
  });
});

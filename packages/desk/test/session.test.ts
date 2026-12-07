// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { OpenDocument } from "../src/app/session.js";
import { documentPaths, documentTree } from "../src/app/tree.js";
import { getPref, setPref } from "../src/app/prefs.js";
import { handleStorage } from "../src/storage/handle.js";
import { fakeRoot, seedFake } from "./fake-handles.js";

async function setup(files: Record<string, string>) {
  const root = fakeRoot();
  for (const [p, t] of Object.entries(files)) await seedFake(root, p, t);
  return { root, storage: handleStorage(root) };
}

const read = async (s: ReturnType<typeof handleStorage>, p: string) => new TextDecoder("utf-8", { ignoreBOM: true }).decode((await s.read(p))!.bytes);

describe("saving (spec 8.5)", () => {
  it("writes when the file is still what was loaded", async () => {
    const { storage } = await setup({ "Doc.md": "one\n" });
    const doc = await OpenDocument.open(storage, "Doc.md");
    expect(await doc.save("two\n")).toEqual({ ok: true });
    expect(await read(storage, "Doc.md")).toBe("two\n");
    expect(await doc.save("three\n")).toEqual({ ok: true });
    expect(await read(storage, "Doc.md")).toBe("three\n");
  });

  it("refuses, writing nothing, when another program changed the file", async () => {
    const { root, storage } = await setup({ "Doc.md": "one\n" });
    const doc = await OpenDocument.open(storage, "Doc.md");
    await seedFake(root, "Doc.md", "theirs\n");
    expect(await doc.changedOnDisk()).toBe(true);
    expect(await doc.save("mine\n")).toEqual({ ok: false, reason: "changed" });
    expect(await read(storage, "Doc.md")).toBe("theirs\n");
    await doc.reload();
    expect(doc.text).toBe("theirs\n");
    expect(await doc.changedOnDisk()).toBe(false);
  });

  it("refuses when the file is gone", async () => {
    const { root, storage } = await setup({ "Doc.md": "one\n" });
    const doc = await OpenDocument.open(storage, "Doc.md");
    root.children.delete("Doc.md");
    expect(await doc.save("mine\n")).toEqual({ ok: false, reason: "missing" });
  });

  it("keeps the person's text as a copy without markers, never over another file", async () => {
    const { storage } = await setup({ "notes/Doc.md": "x\n" });
    const doc = await OpenDocument.open(storage, "notes/Doc.md");
    const when = new Date(2026, 4, 2, 9, 14);
    const mine = "Late &#8288;<!--mica:c:k3J9qzPl2Xa1-->orders<!--/mica:c:k3J9qzPl2Xa1--> ship.\n";
    const first = await doc.keepCopy(mine, when);
    expect(first).toBe("notes/Doc (my copy 2026-05-02 09-14).md");
    expect(await read(storage, first)).toBe("Late orders ship.\n");
    const second = await doc.keepCopy(mine, when);
    expect(second).toBe("notes/Doc (my copy 2026-05-02 09-14 2).md");
    expect(await read(storage, "notes/Doc.md")).toBe("x\n");
  });
});

describe("the document tree", () => {
  it("lists Markdown documents and skips dot-folders, sidecars and empty folders", async () => {
    const { storage } = await setup({
      "Launch.md": "",
      "b/Plan.md": "",
      "b/image.png": "",
      ".git/HEAD.md": "",
      "notes/.mica/k/manifest.json": "{}",
      "notes/Notes.md": "",
      "notes/.drafts/Secret.md": "",
      "empty/readme.txt": "",
      "node_modules/x/README.md": "",
      "Page.mdx": "",
    });
    const tree = await documentTree(storage);
    expect(documentPaths(tree)).toEqual(["b/Plan.md", "notes/Notes.md", "Launch.md"]);
  });
});

describe("preferences", () => {
  it("work when the browser refuses storage", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("refused");
      },
    });
    try {
      setPref("name", "Ines Okafor");
      expect(getPref("name")).toBe("Ines Okafor");
      setPref("name", null);
      expect(getPref("name")).toBeNull();
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it("work when setItem throws", () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: () => null,
        setItem: () => {
          throw new Error("quota");
        },
        removeItem: () => {},
      },
    });
    try {
      setPref("theme", "dark");
      expect(getPref("theme")).toBe("dark");
    } finally {
      if (original) Object.defineProperty(globalThis, "localStorage", original);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});

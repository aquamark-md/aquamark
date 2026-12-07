// SPDX-License-Identifier: MIT
/**
 * The storage contract: one suite every backend must pass. It has no test
 * framework in it, so the same cases run under Vitest in Node (the HTTP
 * backend against the real server, the folder backend against a fake of the
 * browser interface) and inside a real browser (the origin-private file
 * system).
 *
 * Each case gets a fresh, empty backend from the factory, plus `seed`, which
 * puts bytes at a path without the backend's checks, to set up files the
 * backend itself would refuse to write.
 */
import { fileStore } from "../src/storage/file-store.js";
import type { Storage } from "../src/storage/types.js";

export interface Backend {
  storage: Storage;
  seed(path: string, data: Uint8Array | string): Promise<void>;
}

export type Factory = () => Promise<Backend>;

export interface ContractCase {
  name: string;
  run(backend: Backend): Promise<void>;
}

const MiB = 1024 * 1024;
const text = (b: Uint8Array): string => new TextDecoder("utf-8", { ignoreBOM: true }).decode(b);

function check(condition: unknown, what: string): asserts condition {
  if (!condition) throw new Error(`contract: ${what}`);
}

async function refuses(code: string, what: string, f: () => Promise<unknown>): Promise<void> {
  try {
    await f();
  } catch (err) {
    const got = (err as { code?: string }).code;
    check(got === code, `${what}: expected refusal ${code}, got ${got ?? String(err)}`);
    return;
  }
  throw new Error(`contract: ${what}: expected refusal ${code}, but it succeeded`);
}

export const contractCases: ContractCase[] = [
  {
    name: "nothing there: read and stat give null, list gives null",
    async run({ storage }) {
      check((await storage.read("missing.md")) === null, "read of a missing file");
      check((await storage.stat("missing.md")) === null, "stat of a missing file");
      check((await storage.list("missing")) === null, "list of a missing folder");
      const root = await storage.list("");
      check(Array.isArray(root) && root.length === 0, "an empty root lists nothing");
    },
  },
  {
    name: "write creates a file and its folders; read, stat and list agree",
    async run({ storage }) {
      const v = await storage.write("notes/plans/Launch.md", "# Launch\n", null);
      const data = await storage.read("notes/plans/Launch.md");
      check(data && text(data.bytes) === "# Launch\n", "read gives the bytes written");
      check(data.version === v, "read gives the version write returned");
      const st = await storage.stat("notes/plans/Launch.md");
      check(st && st.kind === "file" && st.size === 9 && st.version === v, "stat gives size and version");
      const folder = await storage.stat("notes/plans");
      check(folder && folder.kind === "folder", "stat of a folder");
      const listed = await storage.list("notes");
      check(listed && listed.length === 1 && listed[0]?.name === "plans" && listed[0]?.kind === "folder", "list shows the folder");
    },
  },
  {
    name: "list is sorted by name and shows files and folders",
    async run({ storage }) {
      await storage.write("b.md", "b", null);
      await storage.write("a.md", "a", null);
      await storage.write("c/x.md", "x", null);
      const names = (await storage.list(""))?.map((e) => `${e.kind}:${e.name}`);
      check(JSON.stringify(names) === JSON.stringify(["file:a.md", "file:b.md", "folder:c"]), `sorted listing, got ${JSON.stringify(names)}`);
    },
  },
  {
    name: "write with no expected version refuses an existing file and changes nothing",
    async run({ storage }) {
      await storage.write("Doc.md", "one", null);
      await refuses("changed", "create over an existing file", () => storage.write("Doc.md", "two", null));
      check(text((await storage.read("Doc.md"))!.bytes) === "one", "the file is unchanged");
    },
  },
  {
    name: "write with a stale version refuses; with the current one it writes",
    async run({ storage }) {
      const v1 = await storage.write("Doc.md", "one", null);
      const v2 = await storage.write("Doc.md", "two", v1);
      check(v2 !== v1, "a new version for new bytes");
      await refuses("changed", "write with a stale version", () => storage.write("Doc.md", "three", v1));
      check(text((await storage.read("Doc.md"))!.bytes) === "two", "the stale write changed nothing");
      await refuses("changed", "write expecting a missing file", () => storage.write("Gone.md", "x", v2));
      check((await storage.stat("Gone.md")) === null, "nothing was created");
    },
  },
  {
    name: "a version names exact bytes",
    async run({ storage }) {
      const a = await storage.write("A.md", "same", null);
      const b = await storage.write("B.md", "same", null);
      const c = await storage.write("C.md", "same\n", null);
      check(a === b, "equal bytes, equal versions");
      check(a !== c, "different bytes, different versions");
    },
  },
  {
    name: "a change by another program is seen as a new version",
    async run({ storage, seed }) {
      const v = await storage.write("Doc.md", "mine", null);
      await seed("Doc.md", "theirs");
      const st = await storage.stat("Doc.md");
      check(st && st.kind === "file" && st.version !== v, "stat shows a new version");
      await refuses("changed", "write over another program's change", () => storage.write("Doc.md", "mine again", v));
      check(text((await storage.read("Doc.md"))!.bytes) === "theirs", "their bytes are kept");
    },
  },
  {
    name: "append creates the file and its folders, then adds at the end",
    async run({ storage }) {
      const path = "notes/.mica/k3J9qzPl2Xa1/comments/comments.jsonl";
      await storage.append(path, '{"a":1}\n');
      const v = await storage.append(path, '{"b":2}\n');
      const data = await storage.read(path);
      check(data && text(data.bytes) === '{"a":1}\n{"b":2}\n', "both lines, in order");
      check(data.version === v, "append returns the version read back");
    },
  },
  {
    name: "append keeps what another program wrote before it",
    async run({ storage, seed }) {
      const path = ".mica/k3J9qzPl2Xa1/comments/comments.jsonl";
      await seed(path, "first\n");
      await storage.append(path, "second\n");
      check(text((await storage.read(path))!.bytes) === "first\nsecond\n", "appended after the seeded line");
    },
  },
  {
    name: "paths that leave the folder are refused",
    async run({ storage }) {
      await refuses("outside", "a path climbing above the root", () => storage.read("../secret.md"));
      await refuses("outside", "a climbing write", () => storage.write("a/../../x.md", "x", null));
      await refuses("outside", "an absolute path", () => storage.read("/etc/passwd"));
      await refuses("invalid_path", "a backslash", () => storage.read("a\\b.md"));
      await refuses("invalid_path", "a NUL character", () => storage.stat("a\u0000.md"));
    },
  },
  {
    name: "hidden folders other than .mica are not read",
    async run({ storage, seed }) {
      await seed(".git/config", "x");
      await seed("notes/.hidden/Secret.md", "x");
      await refuses("not_allowed", "reading inside a dot-folder", () => storage.read(".git/config"));
      await refuses("not_allowed", "listing a dot-folder", () => storage.list(".git"));
      await refuses("not_allowed", "stat inside a dot-folder", () => storage.stat("notes/.hidden/Secret.md"));
      const names = (await storage.list(""))?.map((e) => e.name) ?? [];
      check(!names.includes(".git"), "a dot-folder is not listed");
    },
  },
  {
    name: "only Markdown documents and sidecar files may be written",
    async run({ storage }) {
      await refuses("not_allowed", "a text file", () => storage.write("notes.txt", "x", null));
      await refuses("not_allowed", "a page", () => storage.write("index.html", "x", null));
      await refuses("not_allowed", "a component file", () => storage.write("Page.mdx", "x", null));
      await refuses("not_allowed", "a file directly in .mica", () => storage.write(".mica/manifest.json", "{}", null));
      await refuses("not_allowed", "a document in a dot-folder", () => storage.write(".drafts/Doc.md", "x", null));
      await refuses("not_allowed", "an append to a document outside .mica that is not Markdown", () => storage.append("log.txt", "x"));
      await storage.write("Upper.MD", "x", null);
      await storage.write("notes/.mica/key/manifest.json", "{}", null);
      await storage.append("notes/.mica/key/comments/comments.jsonl", "x\n");
      check((await storage.stat("notes/.mica/key/manifest.json"))?.kind === "file", "a sidecar file was written");
    },
  },
  {
    name: "size bounds are checked before reading and before writing",
    async run({ storage, seed }) {
      await seed(".mica/k/comments/comments.jsonl", new Uint8Array(2 * MiB + 1));
      await refuses("too_large", "a thread file over 2 MiB", () => storage.read(".mica/k/comments/comments.jsonl"));
      await seed(".mica/k/manifest.json", new Uint8Array(64 * 1024 + 1));
      await refuses("too_large", "a manifest over its bound", () => storage.read(".mica/k/manifest.json"));
      await refuses("too_large", "writing a document over 4 MiB", () => storage.write("Big.md", new Uint8Array(4 * MiB + 1), null));
      check((await storage.stat("Big.md")) === null, "nothing was written");
      await seed(".mica/j/comments/comments.jsonl", new Uint8Array(2 * MiB - 2));
      await refuses("too_large", "an append past the bound", () => storage.append(".mica/j/comments/comments.jsonl", "abcd"));
    },
  },
  {
    name: "a folder is not a file",
    async run({ storage }) {
      await storage.write("notes/Doc.md", "x", null);
      await refuses("is_folder", "reading a folder", () => storage.read("notes"));
      await refuses("is_folder", "writing over a folder", () => storage.write("notes/sub.md/x.md", "x", null).then(() => storage.write("notes/sub.md", "y", null)));
    },
  },
  {
    name: "text round-trips byte for byte through core's store, byte order mark and CRLF included",
    async run({ storage }) {
      const store = fileStore(storage);
      const original = "﻿# Title\r\nLine with ⁠ and é\r\n";
      await storage.write("Bom.md", original, null);
      check((await store.readText("Bom.md")) === original, "readText keeps the mark and the line breaks");
      await store.writeText("Bom.md", `${original}more\r\n`);
      check((await store.readText("Bom.md")) === `${original}more\r\n`, "writeText replaces the file");
      check((await store.size("Bom.md")) === new TextEncoder().encode(`${original}more\r\n`).length, "size in bytes");
      check((await store.isDirectory("")) === true, "the root is a folder");
      check((await store.list(""))?.join() === "Bom.md", "list gives names");
    },
  },
];

/** Run every case with fresh backends; returns the failures. For a runner without a test framework. */
export async function runContract(make: Factory): Promise<{ name: string; error: string | null }[]> {
  const results: { name: string; error: string | null }[] = [];
  for (const c of contractCases) {
    try {
      await c.run(await make());
      results.push({ name: c.name, error: null });
    } catch (err) {
      results.push({ name: c.name, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return results;
}

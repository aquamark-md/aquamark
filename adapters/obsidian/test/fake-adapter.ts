// SPDX-License-Identifier: MIT
/**
 * An in-memory stand-in for the app's file adapter, strict where the real one
 * may be: `list` gives full vault paths, `mkdir` makes one level only,
 * `append` refuses a missing file, `rename` refuses an existing destination
 * and a missing parent. Hooks let a test act as a second writer.
 */
import type { FileAdapter, FileStat } from "../src/store";

/** Close to the app's `normalizePath`: one `/` between segments, none at the ends, `/` for the root. */
export function fakeNormalize(p: string): string {
  const n = p.replace(/\/+/g, "/").replace(/^\/+|\/+$/g, "").normalize("NFC");
  return n === "" ? "/" : n;
}

export interface FakeAdapter extends FileAdapter {
  files: Map<string, string>;
  folders: Set<string>;
  /** Every path the store passed in, to check that it was normalized. */
  seen: string[];
  /** Runs before an append; return true to drop that append (as if a sync tool lost it). */
  beforeAppend: ((path: string) => boolean | void) | null;
  /** Every file, sorted by path. */
  snapshot(): Record<string, string>;
}

function parent(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "/" : p.slice(0, i);
}

export function fakeAdapter(initial: Record<string, string> = {}): FakeAdapter {
  const files = new Map<string, string>();
  const folders = new Set<string>(["/"]);
  const addFolders = (p: string): void => {
    for (let d = parent(p); d !== "/" && !folders.has(d); d = parent(d)) folders.add(d);
  };
  for (const [p, text] of Object.entries(initial)) {
    files.set(p, text);
    addFolders(p);
  }
  const check = (p: string): string => {
    if (p !== fakeNormalize(p)) throw new Error("path not normalized");
    a.seen.push(p);
    return p;
  };
  const a: FakeAdapter = {
    files,
    folders,
    seen: [],
    beforeAppend: null,
    async read(p) {
      const text = files.get(check(p));
      if (text === undefined) throw new Error("ENOENT");
      return text;
    },
    async write(p, data) {
      check(p);
      if (folders.has(p)) throw new Error("EISDIR");
      if (!folders.has(parent(p))) throw new Error("ENOENT parent");
      files.set(p, data);
    },
    async append(p, data) {
      check(p);
      if (!files.has(p)) throw new Error("ENOENT");
      if (a.beforeAppend?.(p) === true) return;
      files.set(p, (files.get(p) ?? "") + data);
    },
    async exists(p) {
      check(p);
      return files.has(p) || folders.has(p);
    },
    async stat(p): Promise<FileStat | null> {
      check(p);
      if (folders.has(p)) return { type: "folder", size: 0 };
      const text = files.get(p);
      return text === undefined ? null : { type: "file", size: new TextEncoder().encode(text).length };
    },
    async list(p) {
      check(p);
      if (!folders.has(p)) throw new Error("ENOENT");
      const prefix = p === "/" ? "" : `${p}/`;
      const direct = (k: string): boolean => k.startsWith(prefix) && !k.slice(prefix.length).includes("/");
      return { files: [...files.keys()].filter(direct), folders: [...folders].filter((f) => f !== "/" && direct(f)) };
    },
    async mkdir(p) {
      check(p);
      if (files.has(p) || folders.has(p)) throw new Error("EEXIST");
      if (!folders.has(parent(p))) throw new Error("ENOENT parent");
      folders.add(p);
    },
    async rename(from, to) {
      check(from);
      check(to);
      if (files.has(to) || folders.has(to)) throw new Error("EEXIST");
      if (!folders.has(parent(to))) throw new Error("ENOENT parent");
      const text = files.get(from);
      if (text !== undefined) {
        files.delete(from);
        files.set(to, text);
        return;
      }
      if (!folders.has(from)) throw new Error("ENOENT");
      for (const f of [...folders]) {
        if (f === from || f.startsWith(`${from}/`)) {
          folders.delete(f);
          folders.add(to + f.slice(from.length));
        }
      }
      for (const [k, v] of [...files]) {
        if (k.startsWith(`${from}/`)) {
          files.delete(k);
          files.set(to + k.slice(from.length), v);
        }
      }
    },
    snapshot() {
      return Object.fromEntries([...files.entries()].sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0)));
    },
  };
  return a;
}

// SPDX-License-Identifier: MIT
/**
 * A core `FileStore` over the app's file adapter.
 *
 * Sidecars live in `.mica/` folders, and the app leaves folders whose names
 * start with a dot out of its vault index, so they are reached through the
 * adapter (`app.vault.adapter`), not the Vault API. Everything the store needs
 * from the adapter is the small `FileAdapter` interface below, so tests can
 * pass a fake.
 *
 * Every path is relative to the vault root. It is checked with core's
 * `normalizePath` first, which refuses a path that climbs above the root, and
 * then passed through the app's `normalizePath`, injected so that tests need
 * no app.
 */
import { AquaMarkError, threads, type FileStore } from "@aquamark/core";

/** What `stat` reports: enough to tell a file from a folder and to read a size. */
export interface FileStat {
  type: "file" | "folder";
  /** Bytes, for a file. */
  size: number;
}

/**
 * The part of the app's `DataAdapter` this store uses. Paths are normalized
 * vault paths.
 */
export interface FileAdapter {
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  append(path: string, data: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  stat(path: string): Promise<FileStat | null>;
  /** The entries directly inside a folder: the app gives full vault paths. */
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  mkdir(path: string): Promise<void>;
  rename(from: string, to: string): Promise<void>;
}

/** The app's `normalizePath`, or a stand-in for tests. */
export type NormalizePath = (path: string) => string;

/** The last segment of a path. The app's `list` gives full paths; a name passes through unchanged. */
export function entryName(entry: string): string {
  const trimmed = entry.endsWith("/") ? entry.slice(0, -1) : entry;
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

function parentOf(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

/**
 * A `FileStore` over `adapter`. Tree paths are vault paths. A path that is
 * absolute, holds a backslash or a NUL, or climbs above the root is refused
 * with core's `outside` or `invalid_path`.
 */
export function adapterStore(adapter: FileAdapter, normalize: NormalizePath): FileStore {
  /** A checked tree path, for building names; `""` is the root. */
  const tree = (p: string): string => threads.normalizePath(p);
  /** The path the adapter takes. */
  const host = (p: string): string => normalize(tree(p));

  const stat = async (p: string): Promise<FileStat | null> => {
    const t = tree(p);
    if (t === "") return { type: "folder", size: 0 };
    return adapter.stat(normalize(t));
  };

  /** Create every missing folder from the root down to `dir`, one level at a time. */
  const mkdirs = async (dir: string): Promise<void> => {
    const t = tree(dir);
    if (t === "") return;
    const parts = t.split("/");
    for (let i = 1; i <= parts.length; i++) {
      const sub = parts.slice(0, i).join("/");
      const s = await adapter.stat(normalize(sub));
      if (s === null) await adapter.mkdir(normalize(sub));
      else if (s.type !== "folder") throw new AquaMarkError("not_a_folder", `${sub} is not a folder`);
    }
  };

  const writable = async (p: string): Promise<string> => {
    const t = tree(p);
    if (t === "") throw new AquaMarkError("is_directory", "the root is a folder");
    const s = await adapter.stat(normalize(t));
    if (s?.type === "folder") throw new AquaMarkError("is_directory", `${t} is a folder`);
    await mkdirs(parentOf(t));
    return t;
  };

  return {
    async readText(p) {
      const s = await stat(p);
      if (s === null || s.type !== "file") return null;
      return adapter.read(host(p));
    },
    async size(p) {
      const s = await stat(p);
      return s !== null && s.type === "file" ? s.size : null;
    },
    async writeText(p, text) {
      const t = await writable(p);
      await adapter.write(normalize(t), text);
    },
    async appendText(p, text) {
      const t = await writable(p);
      const path = normalize(t);
      if (await adapter.exists(path)) await adapter.append(path, text);
      else await adapter.write(path, text);
    },
    async list(dir) {
      const s = await stat(dir);
      if (s === null || s.type !== "folder") return null;
      const t = tree(dir);
      const listed = await adapter.list(t === "" ? normalize("/") : normalize(t));
      const names = new Set<string>();
      for (const entry of [...listed.files, ...listed.folders]) {
        const name = entryName(entry);
        if (name !== "") names.add(name);
      }
      return [...names].sort();
    },
    async isDirectory(p) {
      return (await stat(p))?.type === "folder";
    },
    async rename(fromP, toP) {
      const from = tree(fromP);
      const to = tree(toP);
      if (from === "" || to === "") throw new AquaMarkError("invalid_path", "the root cannot be moved");
      if (to === from || to.startsWith(from + "/")) throw new AquaMarkError("invalid_path", "cannot move a folder into itself");
      if ((await adapter.stat(normalize(from))) === null) throw new AquaMarkError("not_found", `${from} does not exist`);
      if ((await adapter.stat(normalize(to))) !== null) throw new AquaMarkError("exists", `${to} already exists`);
      await mkdirs(parentOf(to));
      await adapter.rename(normalize(from), normalize(to));
    },
  };
}

/**
 * A store that reads one document's text from `current()` instead of the
 * adapter: the text in the editor, which the app saves to disk a little later.
 * Core's sidecar lookup reads the document to match thread tokens (spec 6.3,
 * step 2), and it must see the same text the edit was planned against.
 * Writes to that path still go to `store`.
 */
export function withDocument(store: FileStore, docPath: string, current: () => string | null): FileStore {
  const doc = threads.normalizePath(docPath);
  const isDoc = (p: string): boolean => threads.normalizePath(p) === doc;
  return {
    ...store,
    async readText(p) {
      return isDoc(p) ? current() : store.readText(p);
    },
    async size(p) {
      if (!isDoc(p)) return store.size(p);
      const text = current();
      return text === null ? null : threads.utf8Length(text);
    },
    async isDirectory(p) {
      return isDoc(p) ? false : store.isDirectory(p);
    },
  };
}

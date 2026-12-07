// SPDX-License-Identifier: MIT
/**
 * Core's `FileStore` over the app's `Storage`, so core's sidecar, thread and
 * review functions run unchanged on any backend.
 *
 * Text is UTF-8. A byte order mark is kept in the text, so that writing the
 * text back gives the same bytes. Nothing is ever moved or deleted: `rename`
 * refuses.
 */
import type { FileStore } from "@aquamark/core";
import { StorageError, isStorageError, type Storage } from "./types.js";

const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

/** Bytes as text, keeping a byte order mark. */
export function decodeText(bytes: Uint8Array): string {
  return decoder.decode(bytes);
}

export function fileStore(storage: Storage): FileStore {
  return {
    async readText(path) {
      const data = await storage.read(path);
      return data ? decodeText(data.bytes) : null;
    },
    async size(path) {
      try {
        const st = await storage.stat(path);
        return st && st.kind === "file" ? st.size : null;
      } catch (err) {
        // A file over its bound still has a size: report one past the bound,
        // so the caller's own size check refuses it.
        if (isStorageError(err, "too_large")) return Number.MAX_SAFE_INTEGER;
        throw err;
      }
    },
    async writeText(path, text) {
      const st = await storage.stat(path);
      if (st && st.kind === "folder") throw new StorageError("is_folder", `${path} is a folder`);
      await storage.write(path, text, st ? st.version : null);
    },
    async appendText(path, text) {
      await storage.append(path, text);
    },
    async list(dir) {
      const entries = await storage.list(dir);
      return entries ? entries.map((e) => e.name) : null;
    },
    async isDirectory(path) {
      const st = await storage.stat(path);
      return st !== null && st.kind === "folder";
    },
    async rename() {
      throw new StorageError("not_allowed", "the app never moves or renames files");
    },
  };
}

// SPDX-License-Identifier: MIT
/**
 * The browser backends: a folder the user picked through the File System
 * Access interface, and the origin-private file system. Both hand the app a
 * `FileSystemDirectoryHandle` for the root, so one implementation serves
 * both.
 *
 * The interface has no compare-and-swap, so `write` compares the version
 * immediately before it writes; a write by another program in between is
 * not detected (spec 8.5 asks for the re-read, which this is). `append` reads
 * the file back after writing, as spec 8.2 asks where there is no atomic
 * append.
 */
import { checkSize, isHiddenName, readablePath, toBytes, versionOf, writablePath } from "../shared/policy.js";
import { StorageError, type Entry, type FileData, type Stat, type Storage } from "./types.js";

function parts(p: string): string[] {
  return p === "" ? [] : p.split("/");
}

function domName(err: unknown): string {
  return typeof err === "object" && err !== null && "name" in err ? String((err as { name: unknown }).name) : "";
}

/** Turn a platform error into a `StorageError`, naming the path and the class only. */
function storageFailure(err: unknown, path: string): StorageError {
  if (err instanceof StorageError) return err;
  const name = domName(err);
  if (name === "NotFoundError") return new StorageError("not_found", `${path} does not exist`);
  if (name === "TypeMismatchError") return new StorageError("is_folder", `${path} is not the kind of entry expected`);
  if (name === "NotAllowedError" || name === "SecurityError") return new StorageError("unavailable", `access to ${path} was not granted`);
  return new StorageError("unavailable", `${path} could not be reached (${name || "error"})`);
}

export function handleStorage(root: FileSystemDirectoryHandle): Storage {
  async function folder(segs: string[], create: boolean): Promise<FileSystemDirectoryHandle | null> {
    let dir = root;
    for (const seg of segs) {
      try {
        dir = await dir.getDirectoryHandle(seg, { create });
      } catch (err) {
        const name = domName(err);
        if (name === "NotFoundError" || name === "TypeMismatchError") {
          if (create) throw new StorageError("is_folder", "a file stands where a folder is needed");
          return null;
        }
        throw err;
      }
    }
    return dir;
  }

  /** The entry at a path: a file handle, a folder handle, or null. */
  async function entryAt(path: string): Promise<FileSystemFileHandle | FileSystemDirectoryHandle | null> {
    const segs = parts(path);
    if (segs.length === 0) return root;
    const dir = await folder(segs.slice(0, -1), false);
    if (!dir) return null;
    const last = segs[segs.length - 1] as string;
    try {
      return await dir.getFileHandle(last);
    } catch (err) {
      const name = domName(err);
      if (name === "TypeMismatchError") return dir.getDirectoryHandle(last);
      if (name === "NotFoundError") return null;
      throw err;
    }
  }

  async function fileAt(path: string, create: boolean): Promise<FileSystemFileHandle | null> {
    const segs = parts(path);
    const dir = await folder(segs.slice(0, -1), create);
    if (!dir) return null;
    try {
      return await dir.getFileHandle(segs[segs.length - 1] as string, { create });
    } catch (err) {
      const name = domName(err);
      if (name === "TypeMismatchError") throw new StorageError("is_folder", `${path} is a folder`);
      if (name === "NotFoundError") return null;
      throw err;
    }
  }

  async function bytesOf(handle: FileSystemFileHandle, path: string): Promise<Uint8Array> {
    const file = await handle.getFile();
    checkSize(path, file.size);
    return new Uint8Array(await file.arrayBuffer());
  }

  async function writeAll(handle: FileSystemFileHandle, bytes: Uint8Array, at?: number): Promise<void> {
    const stream = await handle.createWritable({ keepExistingData: at !== undefined });
    try {
      if (at !== undefined) await stream.seek(at);
      await stream.write(bytes as Uint8Array<ArrayBuffer>);
      await stream.close();
    } catch (err) {
      try {
        await stream.abort();
      } catch {
        // The first failure is the one to report.
      }
      throw err;
    }
  }

  return {
    async list(dir) {
      const path = readablePath(dir);
      try {
        const handle = await entryAt(path);
        if (!handle || handle.kind !== "directory") return null;
        const out: Entry[] = [];
        for await (const child of (handle as FileSystemDirectoryHandle).values()) {
          if (isHiddenName(child.name)) continue;
          out.push({ name: child.name, kind: child.kind === "directory" ? "folder" : "file" });
        }
        return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
      } catch (err) {
        throw storageFailure(err, path);
      }
    },

    async read(p): Promise<FileData | null> {
      const path = readablePath(p);
      try {
        const handle = await entryAt(path);
        if (!handle) return null;
        if (handle.kind !== "file") throw new StorageError("is_folder", `${path} is a folder`);
        const bytes = await bytesOf(handle as FileSystemFileHandle, path);
        return { bytes, version: await versionOf(bytes) };
      } catch (err) {
        throw storageFailure(err, path);
      }
    },

    async stat(p): Promise<Stat | null> {
      const path = readablePath(p);
      try {
        const handle = await entryAt(path);
        if (!handle) return null;
        if (handle.kind === "directory") return { kind: "folder" };
        const file = await (handle as FileSystemFileHandle).getFile();
        checkSize(path, file.size);
        const bytes = new Uint8Array(await file.arrayBuffer());
        return { kind: "file", size: bytes.length, version: await versionOf(bytes) };
      } catch (err) {
        throw storageFailure(err, path);
      }
    },

    async write(p, data, expected) {
      const path = writablePath(p);
      const bytes = toBytes(data);
      checkSize(path, bytes.length);
      try {
        const existing = await fileAt(path, false);
        if (existing) {
          const current = await versionOf(await bytesOf(existing, path));
          if (expected === null || current !== expected) throw new StorageError("changed", `${path} changed since it was read`);
        } else if (expected !== null) {
          throw new StorageError("changed", `${path} no longer exists`);
        }
        const handle = existing ?? (await fileAt(path, true));
        if (!handle) throw new StorageError("unavailable", `${path} could not be created`);
        await writeAll(handle, bytes);
        return await versionOf(bytes);
      } catch (err) {
        throw storageFailure(err, path);
      }
    },

    async append(p, text) {
      const path = writablePath(p);
      const chunk = toBytes(text);
      try {
        const handle = await fileAt(path, true);
        if (!handle) throw new StorageError("unavailable", `${path} could not be created`);
        for (let attempt = 0; attempt < 2; attempt++) {
          const size = (await handle.getFile()).size;
          checkSize(path, size + chunk.length);
          await writeAll(handle, chunk, size);
          const after = await bytesOf(handle, path);
          if (holdsAt(after, chunk, size)) return await versionOf(after);
        }
        throw new StorageError("not_confirmed", `the appended text could not be confirmed in ${path}`);
      } catch (err) {
        throw storageFailure(err, path);
      }
    },
  };
}

/** True when `chunk` occurs in `bytes` at or after `from`. */
export function holdsAt(bytes: Uint8Array, chunk: Uint8Array, from: number): boolean {
  outer: for (let i = from; i + chunk.length <= bytes.length; i++) {
    for (let j = 0; j < chunk.length; j++) if (bytes[i + j] !== chunk[j]) continue outer;
    return true;
  }
  return chunk.length === 0;
}

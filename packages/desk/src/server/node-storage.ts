// SPDX-License-Identifier: MIT
/**
 * The storage interface on the local disk, for the server. It never leaves
 * the folder: every path is checked under the shared policy, then resolved
 * to its real path, symbolic links included, and refused when that real
 * path is outside the root or, read relative to the root, breaks the policy
 * itself. A write never follows a symbolic link at the file itself, and
 * folders it creates are checked one by one. Nothing is moved or deleted.
 *
 * Errors name the path and a class, never file content.
 */
import { constants, type Stats } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { checkSize, isHiddenName, mayRead, mayWrite, readablePath, toBytes, versionOf, writablePath } from "../shared/policy.js";
import { StorageError, type Entry, type FileData, type Stat, type Storage } from "../storage/types.js";

function code(err: unknown): string {
  return typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "";
}

export interface NodeStorage extends Storage {
  /** The folder's real path. */
  readonly root: string;
  /** The real path of an existing file or folder inside the folder that may be read, or null when there is none. */
  realFile(p: string): Promise<string | null>;
}

/** Open the folder `root`. Throws when it is not an existing folder. */
export async function nodeStorage(rootPath: string): Promise<NodeStorage> {
  const root = await fs.realpath(path.resolve(rootPath));
  if (!(await fs.stat(root)).isDirectory()) throw new StorageError("not_found", "the folder is not a folder");

  const inside = (real: string): boolean => real === root || real.startsWith(root + path.sep);
  const relative = (real: string): string => path.relative(root, real).split(path.sep).join("/");
  const join = (p: string): string => (p === "" ? root : path.join(root, ...p.split("/")));

  /** The real path of what `p` names, or null when nothing is there. Refuses an escape. */
  async function real(p: string, rule: (rel: string) => boolean = mayRead): Promise<string | null> {
    let r: string;
    try {
      r = await fs.realpath(join(p));
    } catch (err) {
      if (code(err) === "ENOENT" || code(err) === "ENOTDIR") return null;
      throw new StorageError("unavailable", `${p} could not be reached (${code(err) || "error"})`);
    }
    if (!inside(r)) throw new StorageError("outside", `${p} leads outside the folder`);
    if (!rule(relative(r))) throw new StorageError("not_allowed", `${p} leads to a place the app does not use`);
    return r;
  }

  /** Make sure every folder above `p` exists inside the root, creating them one by one. */
  async function parents(p: string): Promise<string> {
    const segs = p.split("/").slice(0, -1);
    let dir = root;
    for (const seg of segs) {
      const next = path.join(dir, seg);
      try {
        await fs.mkdir(next);
      } catch (err) {
        if (code(err) !== "EEXIST") throw new StorageError("unavailable", `a folder for ${p} could not be made (${code(err)})`);
      }
      const r = await fs.realpath(next);
      if (!inside(r)) throw new StorageError("outside", `${p} leads outside the folder`);
      if (!(await fs.stat(r)).isDirectory()) throw new StorageError("is_folder", `a file stands where a folder of ${p} is needed`);
      dir = r;
    }
    return dir;
  }

  /** The file at `p` for writing: its real path, checked, or null when it does not exist. Refuses a link at the file itself. */
  async function target(p: string): Promise<{ file: string; stat: Stats | null }> {
    const dir = await parents(p);
    const file = path.join(dir, p.split("/").pop() as string);
    let st: Stats | null = null;
    try {
      st = await fs.lstat(file);
    } catch (err) {
      if (code(err) !== "ENOENT") throw new StorageError("unavailable", `${p} could not be reached (${code(err)})`);
    }
    if (st?.isSymbolicLink()) throw new StorageError("not_allowed", `${p} is a link; the app does not write through links`);
    if (st?.isDirectory()) throw new StorageError("is_folder", `${p} is a folder`);
    if (st && !st.isFile()) throw new StorageError("not_allowed", `${p} is not a regular file`);
    if (!mayWrite(relative(file))) throw new StorageError("not_allowed", `${p} may not be written`);
    return { file, stat: st };
  }

  async function readBounded(file: string, p: string): Promise<Uint8Array> {
    const handle = await fs.open(file, constants.O_RDONLY);
    try {
      const st = await handle.stat();
      if (!st.isFile()) throw new StorageError("is_folder", `${p} is not a file`);
      checkSize(p, st.size);
      const out = new Uint8Array(st.size);
      let at = 0;
      while (at < st.size) {
        const { bytesRead } = await handle.read(out, at, st.size - at, at);
        if (bytesRead === 0) break;
        at += bytesRead;
      }
      return at === st.size ? out : out.slice(0, at);
    } finally {
      await handle.close();
    }
  }

  const storage: NodeStorage = {
    root,

    async realFile(p) {
      return real(readablePath(p));
    },

    async list(dir) {
      const p = readablePath(dir);
      const r = await real(p);
      if (!r) return null;
      if (!(await fs.stat(r)).isDirectory()) return null;
      const out: Entry[] = [];
      for (const d of await fs.readdir(r, { withFileTypes: true })) {
        if (isHiddenName(d.name)) continue;
        let kind: Entry["kind"] | null = d.isDirectory() ? "folder" : d.isFile() ? "file" : null;
        if (d.isSymbolicLink()) {
          // A link is shown only when it leads to a file or folder inside the root.
          try {
            const to = await fs.realpath(path.join(r, d.name));
            if (!inside(to) || !mayRead(relative(to))) continue;
            const st = await fs.stat(to);
            kind = st.isDirectory() ? "folder" : st.isFile() ? "file" : null;
          } catch {
            continue;
          }
        }
        if (kind) out.push({ name: d.name, kind });
      }
      return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    },

    async read(p0): Promise<FileData | null> {
      const p = readablePath(p0);
      const r = await real(p);
      if (!r) return null;
      if ((await fs.stat(r)).isDirectory()) throw new StorageError("is_folder", `${p} is a folder`);
      const bytes = await readBounded(r, p);
      return { bytes, version: await versionOf(bytes) };
    },

    async stat(p0): Promise<Stat | null> {
      const p = readablePath(p0);
      const r = await real(p);
      if (!r) return null;
      const st = await fs.stat(r);
      if (st.isDirectory()) return { kind: "folder" };
      if (!st.isFile()) return null;
      const bytes = await readBounded(r, p);
      return { kind: "file", size: bytes.length, version: await versionOf(bytes) };
    },

    async write(p0, data, expected) {
      const p = writablePath(p0);
      const bytes = toBytes(data);
      checkSize(p, bytes.length);
      const { file, stat } = await target(p);
      if (!stat) {
        if (expected !== null) throw new StorageError("changed", `${p} no longer exists`);
        try {
          await fs.writeFile(file, bytes, { flag: constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0) });
        } catch (err) {
          if (code(err) === "EEXIST") throw new StorageError("changed", `${p} was created by another program`);
          throw new StorageError("unavailable", `${p} could not be written (${code(err)})`);
        }
        return versionOf(bytes);
      }
      if (expected === null) throw new StorageError("changed", `${p} already exists`);
      const current = await versionOf(await readBounded(file, p));
      if (current !== expected) throw new StorageError("changed", `${p} changed since it was read`);
      try {
        await fs.writeFile(file, bytes, { flag: constants.O_WRONLY | constants.O_TRUNC | (constants.O_NOFOLLOW ?? 0) });
      } catch (err) {
        throw new StorageError("unavailable", `${p} could not be written (${code(err)})`);
      }
      return versionOf(bytes);
    },

    async append(p0, text) {
      const p = writablePath(p0);
      const chunk = toBytes(text);
      const { file, stat } = await target(p);
      for (let attempt = 0; attempt < 2; attempt++) {
        const size = attempt === 0 && !stat ? 0 : (await fs.stat(file).catch(() => null))?.size ?? 0;
        checkSize(p, size + chunk.length);
        try {
          await fs.appendFile(file, chunk, { flag: constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | (constants.O_NOFOLLOW ?? 0) });
        } catch (err) {
          throw new StorageError("unavailable", `${p} could not be appended to (${code(err)})`);
        }
        const after = await readBounded(file, p);
        if (holds(after, chunk, size)) return versionOf(after);
      }
      throw new StorageError("not_confirmed", `the appended text could not be confirmed in ${p}`);
    },
  };
  return storage;
}

function holds(bytes: Uint8Array, chunk: Uint8Array, from: number): boolean {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).indexOf(Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength), from) >= 0 || chunk.length === 0;
}

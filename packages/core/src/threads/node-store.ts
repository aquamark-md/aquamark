// SPDX-License-Identifier: MIT
/**
 * A `FileStore` over the local disk, for Node. Exported separately as
 * `@aquamark/core/node` so the main entry stays free of platform modules.
 *
 * It never logs. Errors carry a code and the relative file name only, never
 * file content.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { AquaMarkError, type FileStore } from "../types.js";
import { normalizePath } from "./index.js";

function errno(err: unknown): string {
  return typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "unknown";
}

function isMissing(err: unknown): boolean {
  const code = errno(err);
  return code === "ENOENT" || code === "ENOTDIR";
}

function inside(root: string, real: string): boolean {
  const rel = path.relative(root, real);
  return rel === "" || (rel !== ".." && !rel.startsWith(".." + path.sep) && !path.isAbsolute(rel));
}

/**
 * A store rooted at the absolute folder `root`. Every path is resolved inside
 * it; a path that climbs above the root, or through a symbolic link out of
 * it, is refused with an `outside` error.
 *
 * Before any read or write, the deepest part of the path that already exists
 * is resolved through its symbolic links and must still be inside the root's
 * real path; a dangling link is refused. Folders created for a write are
 * created below that checked point.
 */
export function nodeStore(root: string): FileStore {
  if (!path.isAbsolute(root)) throw new AquaMarkError("invalid_root", "the store root must be an absolute path");
  let realRoot: Promise<string> | null = null;
  const base = (): Promise<string> => (realRoot ??= fs.realpath(root));

  const outside = (rel: string): AquaMarkError => new AquaMarkError("outside", `${rel} is outside the tree`);
  const io = (op: string, rel: string, err: unknown): AquaMarkError =>
    err instanceof AquaMarkError ? err : new AquaMarkError("io_error", `${op} failed for ${rel || "the root"} (${errno(err)})`);

  /** The absolute path for `rel`, after checking it and its existing ancestors stay in the root. */
  async function resolve(rel: string): Promise<string> {
    const norm = normalizePath(rel);
    const rootReal = await base();
    const full = norm === "" ? rootReal : path.join(rootReal, ...norm.split("/"));
    let probe = full;
    for (;;) {
      try {
        await fs.lstat(probe);
      } catch (err) {
        if (!isMissing(err)) throw io("check", norm, err);
        const parent = path.dirname(probe);
        if (parent === probe) throw outside(norm);
        probe = parent;
        continue;
      }
      let real: string;
      try {
        real = await fs.realpath(probe);
      } catch {
        // It exists but does not resolve: a dangling or looping link.
        throw outside(norm);
      }
      if (!inside(rootReal, real)) throw outside(norm);
      return full;
    }
  }

  return {
    async readText(rel) {
      const full = await resolve(rel);
      try {
        return await fs.readFile(full, "utf8");
      } catch (err) {
        if (isMissing(err)) return null;
        throw io("read", rel, err);
      }
    },
    async size(rel) {
      const full = await resolve(rel);
      try {
        const st = await fs.stat(full);
        return st.isFile() ? st.size : null;
      } catch (err) {
        if (isMissing(err)) return null;
        throw io("stat", rel, err);
      }
    },
    async writeText(rel, text) {
      const full = await resolve(rel);
      try {
        await fs.mkdir(path.dirname(full), { recursive: true });
        await fs.writeFile(full, text, "utf8");
      } catch (err) {
        throw io("write", rel, err);
      }
    },
    async appendText(rel, text) {
      const full = await resolve(rel);
      try {
        await fs.mkdir(path.dirname(full), { recursive: true });
        await fs.appendFile(full, text, "utf8");
      } catch (err) {
        throw io("append", rel, err);
      }
    },
    async list(rel) {
      const full = await resolve(rel);
      try {
        return (await fs.readdir(full)).sort();
      } catch (err) {
        if (isMissing(err)) return null;
        throw io("list", rel, err);
      }
    },
    async isDirectory(rel) {
      const full = await resolve(rel);
      try {
        return (await fs.stat(full)).isDirectory();
      } catch (err) {
        if (isMissing(err)) return false;
        throw io("stat", rel, err);
      }
    },
    async rename(fromRel, toRel) {
      const from = await resolve(fromRel);
      const to = await resolve(toRel);
      if (from === (await base())) throw new AquaMarkError("invalid_path", "cannot move the root");
      try {
        await fs.lstat(to);
        throw new AquaMarkError("exists", `${normalizePath(toRel)} already exists`);
      } catch (err) {
        if (err instanceof AquaMarkError) throw err;
        if (!isMissing(err)) throw io("rename", toRel, err);
      }
      try {
        await fs.lstat(from);
      } catch (err) {
        if (isMissing(err)) throw new AquaMarkError("not_found", `${normalizePath(fromRel)} does not exist`);
        throw io("rename", fromRel, err);
      }
      try {
        await fs.mkdir(path.dirname(to), { recursive: true });
        await fs.rename(from, to);
      } catch (err) {
        throw io("rename", fromRel, err);
      }
    },
  };
}

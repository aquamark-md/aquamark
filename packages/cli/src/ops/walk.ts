// SPDX-License-Identifier: MIT
/** Expanding the paths a command was given into documents and folders. */
import { AquaMarkError, threads } from "@aquamark/core";
import { UsageError, isUnsupportedDocument, joinPath, treePath, type Workspace } from "./workspace.js";

/** What a list of paths covers. */
export interface Walk {
  /** Documents, in the order found, without repeats. */
  docs: string[];
  /** Folders visited, without repeats. A document's own folder is included. */
  folders: string[];
}

/** True for a document name: ends in `.md`, any case. */
export function isMarkdown(name: string): boolean {
  return /\.md$/i.test(name);
}

/** Folders a walk never enters: hidden ones (the sidecar folder among them) and installed packages. */
function skipFolder(name: string): boolean {
  return name.startsWith(".") || name === "node_modules";
}

/** Options for `walkPaths`. */
export interface WalkOptions {
  /**
   * Also collect files whose names end in `.mdx`, which the format does not
   * apply to (spec 3), so a check can report markers found in them.
   */
  unsupported?: boolean;
}

/**
 * Expand files and folders, relative to the root, into the documents under
 * them. A folder is walked recursively for `.md` files, skipping hidden
 * folders (so `.mica`) and `node_modules`, and also for `.mdx` files when
 * `options.unsupported` is set. A file named directly counts whatever its
 * extension. Throws `not_found` for a path that does not exist.
 */
export async function walkPaths(ws: Workspace, paths: string[], options: WalkOptions = {}): Promise<Walk> {
  const docs: string[] = [];
  const folders: string[] = [];
  const seenDocs = new Set<string>();
  const seenFolders = new Set<string>();
  const addFolder = (f: string): void => {
    if (!seenFolders.has(f)) {
      seenFolders.add(f);
      folders.push(f);
    }
  };
  const addDoc = (d: string): void => {
    if (!seenDocs.has(d)) {
      seenDocs.add(d);
      docs.push(d);
    }
    const i = d.lastIndexOf("/");
    addFolder(i < 0 ? "" : d.slice(0, i));
  };
  const visit = async (dir: string): Promise<void> => {
    addFolder(dir);
    const names = [...((await ws.store.list(dir)) ?? [])].sort();
    for (const name of names) {
      const p = joinPath(dir, name);
      if (await ws.store.isDirectory(p)) {
        if (!skipFolder(name)) await visit(p);
      } else if (isMarkdown(name) || (options.unsupported === true && isUnsupportedDocument(name))) {
        addDoc(p);
      }
    }
  };
  if (paths.length === 0) throw new UsageError("usage", "no path given");
  for (const raw of paths) {
    const p = treePath(raw);
    if (await ws.store.isDirectory(p)) await visit(p);
    else if ((await ws.store.size(p)) !== null) addDoc(threads.normalizePath(p));
    else throw new AquaMarkError("not_found", `${p || "the root"} does not exist`);
  }
  return { docs, folders };
}

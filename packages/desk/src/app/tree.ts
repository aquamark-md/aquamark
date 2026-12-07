// SPDX-License-Identifier: MIT
/**
 * The folder's Markdown documents as a tree. Folders whose names start with
 * a dot are skipped, `.mica` included, and so is `node_modules`; a folder
 * with no document anywhere inside is left out.
 */
import { isHiddenName, isMarkdownName } from "../shared/policy.js";
import type { Storage } from "../storage/types.js";

export interface DocNode {
  kind: "doc";
  name: string;
  path: string;
}

export interface FolderNode {
  kind: "folder";
  name: string;
  path: string;
  children: TreeNode[];
}

export type TreeNode = DocNode | FolderNode;

/** Most folders walked, so a huge folder cannot hang the app. */
export const MAX_FOLDERS = 2000;

function skipFolder(name: string): boolean {
  return name.startsWith(".") || isHiddenName(name) || name === "node_modules";
}

export async function documentTree(storage: Storage): Promise<FolderNode> {
  let folders = 0;
  async function walk(path: string, name: string): Promise<FolderNode> {
    folders++;
    const entries = (await storage.list(path)) ?? [];
    const children: TreeNode[] = [];
    for (const e of entries) {
      const child = path === "" ? e.name : `${path}/${e.name}`;
      if (e.kind === "folder") {
        if (skipFolder(e.name) || folders >= MAX_FOLDERS) continue;
        const sub = await walk(child, e.name);
        if (sub.children.length > 0) children.push(sub);
      } else if (isMarkdownName(e.name) && !e.name.startsWith(".")) {
        children.push({ kind: "doc", name: e.name, path: child });
      }
    }
    children.sort((a, b) => (a.kind !== b.kind ? (a.kind === "folder" ? -1 : 1) : a.name.localeCompare(b.name)));
    return { kind: "folder", name, path, children };
  }
  return walk("", "");
}

/** Every document path in a tree, in display order. */
export function documentPaths(node: FolderNode): string[] {
  const out: string[] = [];
  for (const c of node.children) {
    if (c.kind === "doc") out.push(c.path);
    else out.push(...documentPaths(c));
  }
  return out;
}

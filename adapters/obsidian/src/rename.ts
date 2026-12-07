// SPDX-License-Identifier: MIT
/**
 * Keep a note's sidecar with it after the app has renamed or moved the note
 * (spec 6.3, last paragraph).
 *
 * Core's `moveDocument` moves the file itself, but here the app has already
 * moved it when the plugin hears of it, so this does the sidecar's part only:
 *
 * 1. In the old folder, find the sidecar whose manifest names the old file
 *    name; failing that, one whose threads share a token with a marker in the
 *    note's current text (spec 6.3, step 2).
 * 2. Renamed in the same folder: repair the manifest to the new name.
 * 3. Moved to another folder: move `<old>/.mica/<key>` to `<new>/.mica/<key>`,
 *    refusing when that folder already has a sidecar with the key, then
 *    repair the manifest if the name changed or the sidecar was found by token.
 *
 * When more than one sidecar qualifies, nothing is changed and the result
 * says so: a person must choose (spec 6.3, step 4).
 */
import { AquaMarkError, threads, type FileStore, type SidecarRef } from "@aquamark/core";
import { withDocument } from "./store";

export type RenameOutcome =
  /** The note had no sidecar: nothing to do. */
  | { status: "none" }
  /** The manifest now names the new file name; the sidecar did not move. */
  | { status: "renamed"; sidecar: string }
  /** The sidecar moved to the new folder (and its manifest was repaired if needed). */
  | { status: "moved"; from: string; sidecar: string }
  /** The new folder already has a sidecar with the same key: nothing was changed. */
  | { status: "collision"; sidecar: string; target: string }
  /** More than one sidecar qualifies: nothing was changed. */
  | { status: "ambiguous_sidecar"; candidates: number }
  /** Old and new path are the same, or the note is not one the format applies to. */
  | { status: "skipped" };

function dirOf(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

function baseOf(p: string): string {
  return p.slice(p.lastIndexOf("/") + 1);
}

async function exists(store: FileStore, p: string): Promise<boolean> {
  return (await store.size(p)) !== null || (await store.isDirectory(p));
}

/**
 * Bring a note's sidecar along after the app moved the note from `oldPath`
 * to `newPath`. `text` is the note's current text, used to match tokens when
 * no manifest names the old file name.
 */
export async function followRename(store: FileStore, oldPath: string, newPath: string, text: string): Promise<RenameOutcome> {
  const from = threads.normalizePath(oldPath);
  const to = threads.normalizePath(newPath);
  if (from === to) return { status: "skipped" };
  const name = baseOf(to);
  if (!threads.isDocumentName(name)) throw new AquaMarkError("invalid_document_name", "invalid document name");

  // Core's lookup, as if the note were still at its old path with its current text.
  const lookup = await threads.findSidecar(withDocument(store, from, () => text), from);
  if (lookup.status === "none") return { status: "none" };
  if (lookup.status === "ambiguous_sidecar") return { status: "ambiguous_sidecar", candidates: lookup.candidates.length };

  const sidecar = lookup.sidecar;
  if (dirOf(from) === dirOf(to)) {
    await threads.repairManifest(store, sidecar, name);
    return { status: "renamed", sidecar: sidecar.dir };
  }
  const target: SidecarRef = threads.sidecarPaths(to, sidecar.key);
  if (await exists(store, target.dir)) return { status: "collision", sidecar: sidecar.dir, target: target.dir };
  await store.rename(sidecar.dir, target.dir);
  if (lookup.repairManifest || name !== baseOf(from)) await threads.repairManifest(store, target, name);
  return { status: "moved", from: sidecar.dir, sidecar: target.dir };
}

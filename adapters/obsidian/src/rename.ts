// SPDX-License-Identifier: MIT
/**
 * Keep a note's sidecar with it after the app has renamed or moved the note
 * (spec 6.3, last paragraph).
 *
 * Here the app has already moved the note when the plugin hears of it, so
 * this is core's `threads.followDocument`, which does the sidecar's part
 * only: find the sidecar in the old folder by manifest, or by a token shared
 * with the note's current text; repair the manifest after a rename in the
 * same folder; move the sidecar after a move to another folder, refusing
 * when that folder already has one with the same key. When more than one
 * sidecar qualifies, nothing is changed and a person must choose.
 */
import { threads, type FileStore } from "@aquamark/core";

/** What following a rename did: core's `threads.FollowOutcome`. */
export type RenameOutcome = threads.FollowOutcome;

/**
 * Bring a note's sidecar along after the app moved the note from `oldPath`
 * to `newPath`. `text` is the note's current text, used to match tokens when
 * no manifest names the old file name.
 */
export function followRename(store: FileStore, oldPath: string, newPath: string, text: string): Promise<RenameOutcome> {
  return threads.followDocument(store, oldPath, newPath, text);
}

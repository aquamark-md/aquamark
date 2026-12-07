// SPDX-License-Identifier: MIT
/**
 * The one way the app reaches files. Three backends implement it: HTTP to
 * the local server, a folder the user picks in the browser, and the
 * browser's origin-private file system. The app's features never ask which
 * one they have.
 *
 * Paths are relative to the folder's root, POSIX style, as core's
 * `threads.normalizePath` gives them; `""` is the root. A backend refuses a
 * path that climbs above the root, and refuses to write anything the write
 * policy (`../shared/policy.ts`) does not allow.
 *
 * A version stamp names a file's exact bytes: two reads give the same stamp
 * exactly when the bytes are the same.
 */

/** What a folder holds, one level deep. */
export interface Entry {
  name: string;
  kind: "file" | "folder";
}

/** What `stat` reports. A folder has no size or version. */
export type Stat = { kind: "file"; size: number; version: string } | { kind: "folder" };

/** A file's bytes and their version stamp. */
export interface FileData {
  bytes: Uint8Array;
  version: string;
}

export interface Storage {
  /**
   * The entries directly inside a folder, sorted by name, or null when it
   * does not exist. Entries whose names start with a dot are left out,
   * except `.mica`.
   */
  list(dir: string): Promise<Entry[] | null>;
  /**
   * A file's bytes with their version stamp, or null when there is no file.
   * Refuses `too_large` before reading a file over its size bound.
   */
  read(path: string): Promise<FileData | null>;
  /**
   * Replace a file, only if it still has the version `expected`, or, when
   * `expected` is null, only if it does not exist yet. Creates parent folders.
   * Refuses `changed` otherwise and writes nothing. Returns the new version.
   */
  write(path: string, data: Uint8Array | string, expected: string | null): Promise<string>;
  /**
   * Append text to a file, creating it and its parent folders as needed,
   * then read it back: refuses `not_confirmed` when the text is not found
   * where it was written. Returns the new version.
   */
  append(path: string, text: string): Promise<string>;
  /** A file's kind, size and version, or a folder's kind; null when nothing is there. */
  stat(path: string): Promise<Stat | null>;
}

export type StorageErrorCode =
  | "changed"
  | "not_found"
  | "is_folder"
  | "too_large"
  | "not_allowed"
  | "outside"
  | "invalid_path"
  | "not_confirmed"
  | "unavailable";

/**
 * Why a storage call failed. The message names a path and a class, never
 * file content.
 */
export class StorageError extends Error {
  readonly code: StorageErrorCode;
  constructor(code: StorageErrorCode, message: string) {
    super(message);
    this.name = "StorageError";
    this.code = code;
  }
}

export function isStorageError(err: unknown, code?: StorageErrorCode): err is StorageError {
  return err instanceof StorageError && (code === undefined || err.code === code);
}

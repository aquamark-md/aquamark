// SPDX-License-Identifier: MIT
/**
 * One open document: its text and version as loaded, and saving under spec
 * section 8.5. A save re-reads the file and writes only if it is still the
 * version that was loaded; otherwise it writes nothing and says so, and the
 * person chooses to reload or to keep their text as a copy. Nothing is ever
 * overwritten silently.
 */
import { markers } from "@aquamark/core";
import { decodeText } from "../storage/file-store.js";
import { StorageError, isStorageError, type Storage } from "../storage/types.js";

export type SaveOutcome = { ok: true } | { ok: false; reason: "changed" | "missing" };

export class OpenDocument {
  readonly path: string;
  /** The text as last loaded or saved. */
  text: string;
  /** Its version stamp. */
  version: string;

  private constructor(
    private readonly storage: Storage,
    path: string,
    text: string,
    version: string,
  ) {
    this.path = path;
    this.text = text;
    this.version = version;
  }

  static async open(storage: Storage, path: string): Promise<OpenDocument> {
    const data = await storage.read(path);
    if (!data) throw new StorageError("not_found", `${path} does not exist`);
    return new OpenDocument(storage, path, decodeText(data.bytes), data.version);
  }

  /** Write `next` if the file still holds what was loaded. */
  async save(next: string): Promise<SaveOutcome> {
    const now = await this.storage.stat(this.path);
    if (!now || now.kind !== "file") return { ok: false, reason: "missing" };
    if (now.version !== this.version) return { ok: false, reason: "changed" };
    try {
      this.version = await this.storage.write(this.path, next, this.version);
    } catch (err) {
      if (isStorageError(err, "changed")) return { ok: false, reason: "changed" };
      throw err;
    }
    this.text = next;
    return { ok: true };
  }

  /** True when the file's version is no longer the one loaded. */
  async changedOnDisk(): Promise<boolean> {
    const now = await this.storage.stat(this.path);
    return !now || now.kind !== "file" || now.version !== this.version;
  }

  /** Read the file again. */
  async reload(): Promise<void> {
    const data = await this.storage.read(this.path);
    if (!data) throw new StorageError("not_found", `${this.path} does not exist`);
    this.text = decodeText(data.bytes);
    this.version = data.version;
  }

  /** Take a version written by the app itself (after a review action). */
  adopt(text: string, version: string): void {
    this.text = text;
    this.version = version;
  }

  /**
   * Keep `text` as a new document beside this one and return its path. The
   * copy has its markers removed: with them, it would claim the original's
   * threads by token (spec 6.3, step 2).
   */
  async keepCopy(text: string, when: Date = new Date()): Promise<string> {
    const slash = this.path.lastIndexOf("/");
    const folder = slash < 0 ? "" : this.path.slice(0, slash + 1);
    const base = this.path.slice(slash + 1).replace(/\.md$/i, "");
    const pad = (n: number): string => String(n).padStart(2, "0");
    const stamp = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}-${pad(when.getMinutes())}`;
    const body = markers.strip(text);
    for (let n = 1; n < 100; n++) {
      const path = `${folder}${base} (my copy ${stamp}${n > 1 ? ` ${n}` : ""}).md`;
      try {
        await this.storage.write(path, body, null);
        return path;
      } catch (err) {
        if (!isStorageError(err, "changed")) throw err;
      }
    }
    throw new StorageError("unavailable", "no free name for the copy");
  }
}

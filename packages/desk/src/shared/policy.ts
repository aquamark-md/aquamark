// SPDX-License-Identifier: MIT
/**
 * What the app may read and write, shared by the local server and every
 * browser backend so that all of them refuse the same things.
 *
 * - A path is normalized by core's rules: no absolute path, no backslash,
 *   nothing that climbs above the root.
 * - Reading skips folders whose names start with a dot, except `.mica`.
 * - Writing is allowed only for a Markdown document (`.md`, any case) outside
 *   every dot-folder, and for a file at least two levels inside a `.mica`
 *   folder (`.mica/<key>/...`): a sidecar's manifest and thread files.
 * - Every file has a size bound, checked before it is read (spec 7.5 for
 *   thread files).
 */
import { threads } from "@aquamark/core";
import { StorageError } from "../storage/types.js";

/** Bytes. */
export const LIMITS = {
  /** A thread file and its conflict copies: spec 7.5. */
  comments: threads.LIMITS.fileBytes,
  /** A sidecar's manifest: core's bound. */
  manifest: threads.MANIFEST_MAX_BYTES,
  /** A Markdown document. */
  document: 4 * 1024 * 1024,
  /** An image shown in the preview. */
  image: 10 * 1024 * 1024,
  /** Anything else. */
  other: 4 * 1024 * 1024,
} as const;

/** Image types the preview shows, by extension. */
export const IMAGE_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
};

const SIDECAR = threads.SIDECAR_DIR;

/** The normalized path, or a `StorageError` (`outside` or `invalid_path`). */
export function cleanPath(p: string): string {
  try {
    return threads.normalizePath(p);
  } catch (err) {
    const code = (err as { code?: string }).code === "outside" ? "outside" : "invalid_path";
    throw new StorageError(code, code === "outside" ? "the path is outside the folder" : "the path is not valid");
  }
}

function segments(p: string): string[] {
  return p === "" ? [] : p.split("/");
}

/** True for a Markdown document's name (spec 10.2): ends in `.md`, any case. */
export function isMarkdownName(name: string): boolean {
  return /\.md$/i.test(name);
}

/** True when `name` is a folder the tree view and the reads skip: a dot-folder other than `.mica`. */
export function isHiddenName(name: string): boolean {
  return name.startsWith(".") && name !== SIDECAR;
}

/** True when a normalized path may be read: no segment is a hidden name. */
export function mayRead(p: string): boolean {
  return segments(p).every((s) => !isHiddenName(s));
}

/** True when a normalized path may be written (see the module comment). */
export function mayWrite(p: string): boolean {
  const parts = segments(p);
  if (parts.length === 0 || !mayRead(p)) return false;
  const i = parts.indexOf(SIDECAR);
  if (i >= 0) return parts.length - i >= 3 && parts.slice(i + 1).every((s) => s !== SIDECAR);
  return isMarkdownName(parts[parts.length - 1] as string);
}

/** Normalize and check a path for reading. */
export function readablePath(p: string): string {
  const clean = cleanPath(p);
  if (!mayRead(clean)) throw new StorageError("not_allowed", "the app does not read inside hidden folders");
  return clean;
}

/** Normalize and check a path for writing. */
export function writablePath(p: string): string {
  const clean = cleanPath(p);
  if (!mayWrite(clean)) throw new StorageError("not_allowed", "the app writes only Markdown documents and sidecar files");
  return clean;
}

/** The size bound of a normalized path. */
export function sizeLimit(p: string): number {
  const parts = segments(p);
  const name = parts[parts.length - 1] ?? "";
  if (parts.includes(SIDECAR)) {
    if (name === "manifest.json") return LIMITS.manifest;
    if (name.startsWith("comments") && name.endsWith(".jsonl")) return LIMITS.comments;
    return LIMITS.other;
  }
  if (isMarkdownName(name)) return LIMITS.document;
  if (imageType(name)) return LIMITS.image;
  return LIMITS.other;
}

/** Refuse `too_large` when `size` is over the bound for `p`. */
export function checkSize(p: string, size: number): void {
  if (size > sizeLimit(p)) throw new StorageError("too_large", `${p} is over its size bound`);
}

/** The MIME type of an image the preview may show, or null. */
export function imageType(name: string): string | null {
  const m = /\.([A-Za-z0-9]+)$/.exec(name);
  return m ? (IMAGE_TYPES[(m[1] as string).toLowerCase()] ?? null) : null;
}

/** The version stamp of some bytes: their SHA-256, hex. */
export async function versionOf(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  let out = "";
  for (const b of new Uint8Array(digest)) out += b.toString(16).padStart(2, "0");
  return out;
}

const encoder = new TextEncoder();

/** UTF-8 bytes of text, or the bytes themselves. */
export function toBytes(data: Uint8Array | string): Uint8Array {
  return typeof data === "string" ? encoder.encode(data) : data;
}

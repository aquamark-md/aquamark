// SPDX-License-Identifier: MIT
/**
 * The tree an operation works in, the actor it writes for, and the small
 * steps every write shares: reading a document, re-reading it before writing
 * (spec 8.5), and appending thread lines with read-back (spec 8.2).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { AquaMarkError, review, threads, type Actor, type FileStore, type SidecarRef } from "@aquamark/core";
import { nodeStore } from "@aquamark/core/node";

/**
 * Where an operation runs. Every path an operation takes is relative to
 * `root`, POSIX style; nothing resolves outside it.
 */
export interface Workspace {
  /** Absolute, real path of the tree root. Approvals are keyed by it. */
  root: string;
  /** The storage every read and write goes through. */
  store: FileStore;
  /** The clock for line times. Defaults to the system clock. */
  now?: () => Date;
  /** Random bytes for tokens and ids. Defaults to the platform's cryptographic generator. */
  random?: (n: number) => Uint8Array;
  /** The folder approvals are kept in. Defaults to `configDir()`. */
  configDir?: string;
}

/** Options for `openWorkspace`, the same as the optional fields of `Workspace`. */
export interface WorkspaceOptions {
  now?: () => Date;
  random?: (n: number) => Uint8Array;
  configDir?: string;
}

/**
 * Open the folder `root` as a tree on the local disk. The root is resolved to
 * its real path. Throws `not_found` when it does not exist and `not_a_folder`
 * when it is a file.
 */
export async function openWorkspace(root: string, options: WorkspaceOptions = {}): Promise<Workspace> {
  let real: string;
  try {
    real = await fs.realpath(path.resolve(root));
  } catch {
    throw new AquaMarkError("not_found", "the tree root does not exist");
  }
  if (!(await fs.stat(real)).isDirectory()) throw new AquaMarkError("not_a_folder", "the tree root is not a folder");
  return { ...options, root: real, store: nodeStore(real) };
}

/**
 * A mistake in how an operation was called, as opposed to a refusal: a
 * missing actor, a missing or contradictory option. The command line exits
 * with 2 for these and 1 for every other `AquaMarkError`.
 */
export class UsageError extends AquaMarkError {
  constructor(code: string, message: string) {
    super(code, message);
    this.name = "UsageError";
  }
}

/** Who a write is for: `name` is the person, `via` the agent writing for them, if any. */
export interface ActorInput {
  name?: string | null;
  via?: string | null;
}

/** The most characters an actor's `name` or `via` may hold. The spec sets no bound; this keeps lines small. */
export const MAX_ACTOR_LENGTH = 200;

/**
 * The `actor` object for a line (spec 7.3), from the caller's input. Names
 * are trimmed. Throws `UsageError("actor_required")` without a name: every
 * write needs one.
 */
export function toActor(input: ActorInput | null | undefined): Actor {
  const name = typeof input?.name === "string" ? input.name.trim() : "";
  if (name === "") throw new UsageError("actor_required", "a write needs an actor name (--actor)");
  const via = typeof input?.via === "string" ? input.via.trim() : "";
  if (threads.codePointLength(name) > MAX_ACTOR_LENGTH || threads.codePointLength(via) > MAX_ACTOR_LENGTH) {
    throw new UsageError("actor_too_long", `an actor name or agent name is over ${MAX_ACTOR_LENGTH} characters`);
  }
  return via === "" ? { name } : { name, via };
}

/** A path relative to the tree root, normalized; `""` is the root. Throws `outside` for one that climbs above it. */
export function treePath(p: string): string {
  if (typeof p !== "string") throw new UsageError("usage", "a path is required");
  return threads.normalizePath(p);
}

/** The folder part of a tree path; `""` for the root. */
export function dirOf(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

/** The last segment of a tree path. */
export function baseOf(p: string): string {
  return p.slice(p.lastIndexOf("/") + 1);
}

/** Join tree path segments, skipping empty ones. */
export function joinPath(...parts: string[]): string {
  return parts.filter((s) => s !== "").join("/");
}

/**
 * True for a file the format does not apply to (spec 3): one whose name ends
 * in `.mdx`, in any letter case. Its syntax does not accept HTML comments.
 */
export const isUnsupportedDocument: (p: string) => boolean = review.isUnsupportedDocument;

/**
 * Refuse, before anything is read or written, to write a marker or a guard
 * into a file the format does not apply to (spec 3): `unsupported_document`.
 */
export function refuseUnsupportedDocument(doc: string): void {
  if (isUnsupportedDocument(doc)) {
    throw new AquaMarkError("unsupported_document", `${doc} is not a Markdown document; no marker is written into it`);
  }
}

/** Read a document. Throws `not_found` when it does not exist or is a folder. */
export async function readDocument(ws: Workspace, doc: string): Promise<string> {
  if (await ws.store.isDirectory(doc)) throw new AquaMarkError("not_a_file", `${doc} is a folder`);
  const text = await ws.store.readText(doc);
  if (text === null) throw new AquaMarkError("not_found", `${doc} does not exist`);
  return text;
}

/**
 * Write a document's new text after re-reading it (spec 8.5): refuses with
 * `stale_document` when the text on disk is no longer `planned`, the text the
 * edit was computed from.
 */
export async function writeDocument(ws: Workspace, doc: string, planned: string, next: string): Promise<void> {
  await review.storeWriter(ws.store).apply({ path: doc, before: planned, after: next });
}

/**
 * Put a document back after a later step failed, but only if it still holds
 * exactly what this operation wrote. Never throws.
 */
export async function rollbackDocument(ws: Workspace, doc: string, written: string, original: string): Promise<void> {
  await review.storeWriter(ws.store).rollback({ path: doc, before: original, after: written });
}

/** The sidecar lookup of spec 6.3, refusing to go on when it is ambiguous. */
export function lookupSidecar(ws: Workspace, doc: string): Promise<SidecarRef | null> {
  return review.lookupSidecar(ws.store, doc);
}

/** The current time, from the workspace's clock. */
export function nowOf(ws: Workspace): Date {
  return ws.now ? ws.now() : new Date();
}

/**
 * Mint a thread token that appears neither in the document nor among the
 * sidecar's threads.
 */
export function mintThreadToken(ws: Workspace, doc: string, taken: Iterable<string>): string {
  return review.mintThreadToken(doc, taken, ws.random);
}

/** The fields of a new line, without `id`, `ts`, `thread` and `actor`. */
export type LineFields = review.LineFields;

/**
 * Append lines to a sidecar in order, each with read-back (spec 8.2). Returns
 * their ids. Throws `not_confirmed`, `file_too_large` or `invalid_line` when
 * one cannot be confirmed; lines before it stay, as the file is append-only.
 */
export function appendLines(ws: Workspace, sidecar: SidecarRef, thread: string, actor: Actor, fields: LineFields[]): Promise<string[]> {
  return review.appendLines(ws, sidecar, thread, actor, fields);
}

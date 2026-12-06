// SPDX-License-Identifier: MIT
/**
 * Threads and the sidecar (spec 6, 7, 8).
 *
 * A document's threads live in `comments.jsonl` inside its sidecar folder,
 * `<folder>/.mica/<key>/`. The file is append-only JSON Lines. Folding reads it
 * in file order and yields the current state of every thread.
 *
 * Parsing and folding are pure. Sidecar lookup and appending go through a
 * `FileStore`, so the same code runs against a disk, memory or a host.
 */
import {
  NotImplementedError,
  type Actor,
  type AppendResult,
  type ClaimLine,
  type FileStore,
  type FoldResult,
  type FoldedThread,
  type LineIssue,
  type Manifest,
  type ParsedLine,
  type SidecarLookup,
  type SidecarRef,
  type ThreadLine,
} from "../types.js";

/** Bounds of spec 7.5. */
export const LIMITS = {
  /** Characters in a `body`. */
  body: 4000,
  /** Characters in a `quote`. */
  quote: 1000,
  /** Characters in a `heading`. */
  heading: 512,
  /** Bytes in `comments.jsonl`; a reader checks the size before reading. */
  fileBytes: 2 * 1024 * 1024,
} as const;

/** The sidecar folder's name, beside the document. */
export const SIDECAR_DIR = ".mica";

/** A sidecar key: `[A-Za-z0-9._-]{1,128}` (spec 6.1). */
export const KEY_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

// ---------------------------------------------------------------------------
// Lines (spec 7.1 to 7.5)
// ---------------------------------------------------------------------------

/**
 * Split `comments.jsonl` into physical lines and parse each one. A line that
 * is not valid JSON, not an object, or lacks a base key of spec 7.1 is
 * reported as not ok and never fatal (spec 7.4). A final line without a
 * newline is still read.
 */
export function parseLines(text: string): ParsedLine[] {
  void text;
  throw new NotImplementedError("parseLines");
}

/**
 * Fold lines in file order (spec 7.2): comments with later edits and
 * deletes applied, open or resolved by the last `resolve` or `reopen`,
 * decided by the first `accept` or `reject`, the last `anchor` and `detached`
 * winning, claims collected. Unknown kinds and keys are ignored.
 */
export function fold(text: string): FoldResult {
  void text;
  throw new NotImplementedError("fold");
}

/** Check one line against spec 7.1 and the bounds of 7.5. An empty list means it is valid. */
export function validateLine(line: ThreadLine): LineIssue[] {
  void line;
  throw new NotImplementedError("validateLine");
}

/** The fields a caller supplies for a new line; `id` and `ts` are filled in. */
export type NewLine = Omit<ThreadLine, "id" | "ts"> & { id?: string; ts?: string };

/**
 * Complete a new line: mint an `id` of at least 10 random token characters
 * unless given, and stamp `ts` as RFC 3339 UTC ending in `Z` from `now`.
 */
export function createLine(fields: NewLine, now?: Date, random?: (n: number) => Uint8Array): ThreadLine {
  void fields;
  void now;
  void random;
  throw new NotImplementedError("createLine");
}

/** Serialize a line as one JSON object followed by `\n`. Unknown keys are kept. */
export function serializeLine(line: ThreadLine): string {
  void line;
  throw new NotImplementedError("serializeLine");
}

/** True when `token` has a marker pair in `doc`: the thread is anchored (spec 7.2). */
export function isAnchored(doc: string, token: string): boolean {
  void doc;
  void token;
  throw new NotImplementedError("isAnchored");
}

/**
 * Merge two conflict copies of `comments.jsonl` (spec 8.3): the union of their
 * lines by `id`, ordered by `ts`, ties broken by `id`. Lines are kept byte for
 * byte. Malformed lines from either copy are kept once each, after the rest.
 */
export function mergeCopies(a: string, b: string): string {
  void a;
  void b;
  throw new NotImplementedError("mergeCopies");
}

// ---------------------------------------------------------------------------
// Claims (spec 8.4, experimental)
// ---------------------------------------------------------------------------

/**
 * The unexpired claim on comment `commentId` in a folded thread at time
 * `now`, or null. When several are live, the earliest wins.
 */
export function activeClaim(thread: FoldedThread, commentId: string, now: Date): ClaimLine | null {
  void thread;
  void commentId;
  void now;
  throw new NotImplementedError("activeClaim");
}

/**
 * Whether `actor` may answer comment `commentId` now: false while a claim by a
 * different actor (by `name` and `via`) is unexpired.
 */
export function mayAnswer(thread: FoldedThread, commentId: string, actor: Actor, now: Date): boolean {
  void thread;
  void commentId;
  void actor;
  void now;
  throw new NotImplementedError("mayAnswer");
}

// ---------------------------------------------------------------------------
// Sidecar (spec 6)
// ---------------------------------------------------------------------------

/** Parse and check `manifest.json`. Returns null if it is malformed or `document` holds a path separator. */
export function parseManifest(text: string): Manifest | null {
  void text;
  throw new NotImplementedError("parseManifest");
}

/** The paths of the sidecar with `key` for the document at `docPath`. */
export function sidecarPaths(docPath: string, key: string): SidecarRef {
  void docPath;
  void key;
  throw new NotImplementedError("sidecarPaths");
}

/**
 * Find a document's sidecar (spec 6.3): by manifest, then by a thread token
 * that also appears in a marker in the document, else none. More than one
 * candidate at either step is `ambiguous_sidecar`.
 */
export function findSidecar(store: FileStore, docPath: string): Promise<SidecarLookup> {
  void store;
  void docPath;
  throw new NotImplementedError("findSidecar");
}

/**
 * Create a sidecar for a document that has none: mint a random key unless one
 * is given, and write its manifest. Refuses to overwrite an existing sidecar.
 */
export function createSidecar(store: FileStore, docPath: string, key?: string): Promise<SidecarRef> {
  void store;
  void docPath;
  void key;
  throw new NotImplementedError("createSidecar");
}

/** Rewrite a sidecar's manifest to name `documentName`, keeping unknown keys. */
export function repairManifest(store: FileStore, sidecar: SidecarRef, documentName: string): Promise<void> {
  void store;
  void sidecar;
  void documentName;
  throw new NotImplementedError("repairManifest");
}

/**
 * The sidecar for a document, creating it on first need (spec 6.3, step 3).
 * Repairs the manifest when found by token. Throws `ambiguous_sidecar`.
 */
export function ensureSidecar(store: FileStore, docPath: string): Promise<SidecarRef> {
  void store;
  void docPath;
  throw new NotImplementedError("ensureSidecar");
}

/**
 * Read and fold a sidecar's threads, checking the size bound before reading
 * (spec 7.5). A missing file folds to no threads.
 */
export function readThreads(store: FileStore, sidecar: SidecarRef): Promise<FoldResult> {
  void store;
  void sidecar;
  throw new NotImplementedError("readThreads");
}

/**
 * Append one line (spec 8.1, 8.2): validate it, check the size bound, append,
 * read back, append once more if the line is missing, and report failure
 * rather than claim success.
 */
export function appendLine(store: FileStore, sidecar: SidecarRef, line: ThreadLine): Promise<AppendResult> {
  void store;
  void sidecar;
  void line;
  throw new NotImplementedError("appendLine");
}

/**
 * Rename a document and update its manifest; or move it to another folder and
 * move its sidecar with it (spec 6.3, last paragraph).
 */
export function moveDocument(store: FileStore, fromPath: string, toPath: string): Promise<void> {
  void store;
  void fromPath;
  void toPath;
  throw new NotImplementedError("moveDocument");
}

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

/** A `FileStore` held in memory, for tests and for tools that stage changes. */
export function memoryStore(files?: Record<string, string>): FileStore & { files(): Record<string, string> } {
  void files;
  throw new NotImplementedError("memoryStore");
}

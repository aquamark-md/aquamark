// SPDX-License-Identifier: MIT
/**
 * Comments and suggestions on one note, end to end through the note and its
 * sidecar: comment on a range, reply, resolve, reopen, suggest a change to a
 * range, accept and reject.
 *
 * The actions are core's `review` sequence, which the command line runs too,
 * so both write the same note bytes and the same thread lines in the same
 * order: the note first, then the lines, and the note is put back when the
 * lines cannot be written. This module adds what is the plugin's own: the
 * actor from the settings (a person, without `via`), and its checks and
 * error codes. The note itself is changed by the host through a
 * `DocumentWriter`, so the active note is edited in its editor (and undo
 * works) and any other note through the vault.
 *
 * Before each action, conflict copies beside `comments.jsonl` are merged
 * into it by appending (spec 8.3). Lines are only appended (spec 8.1). Lines
 * of unknown kind, and unknown keys, are never rewritten. Errors carry a
 * stable `code` and never hold note text, comment bodies or names.
 */
import {
  AquaMarkError,
  markers,
  review as core,
  threads,
  type Actor,
  type FileStore,
  type FoldResult,
  type Range,
  type SidecarRef,
} from "@aquamark/core";

/** What a note edit does, for a host that applies it through an editor extension's own commands. */
export type EditOp = core.EditOp;

/** A change to a note: its whole text before and after, and the operation that made it. */
export type DocumentEdit = core.DocumentEdit;

/**
 * How the host changes a note. `apply` refuses with `stale_document` when the
 * note no longer holds `before` (spec 8.5). `rollback` puts `before` back only
 * if the note still holds exactly `after`, and never throws.
 */
export type DocumentWriter = core.DocumentWriter;

/** What every action needs. */
export interface ReviewEnv {
  /** The vault, through the file adapter. */
  store: FileStore;
  /** The actor name from the settings. Every write refuses without one. */
  actorName: string | null | undefined;
  writer: DocumentWriter;
  /** The clock for line times. Defaults to the system clock. */
  now?: () => Date;
  /** Random bytes for tokens and ids. Defaults to the platform's generator. */
  random?: (n: number) => Uint8Array;
}

/** The note an action works on: its vault path and the text it was read as. */
export type DocumentTarget = core.DocumentTarget;

/** The result of every action. */
export type WriteResult = core.WriteResult;

/** The most characters an actor's name may hold, the same bound the command line uses. */
export const MAX_ACTOR_LENGTH = 200;

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

/** The actor for a line: the person named in the settings, without `via` (spec 7.3). */
export function toActor(name: string | null | undefined): Actor {
  const trimmed = typeof name === "string" ? name.trim() : "";
  if (trimmed === "") throw new AquaMarkError("actor_required", "set your name in the settings before writing");
  if (threads.codePointLength(trimmed) > MAX_ACTOR_LENGTH) {
    throw new AquaMarkError("actor_too_long", `the actor name is over ${MAX_ACTOR_LENGTH} characters`);
  }
  return { name: trimmed };
}

function checkBody(body: unknown, required: boolean): string | null {
  if (body === undefined || body === null || body === "") {
    if (required) throw new AquaMarkError("body_required", "a comment needs text");
    return null;
  }
  if (typeof body !== "string" || body.trim() === "") throw new AquaMarkError("body_required", "the comment is empty");
  if (threads.codePointLength(body) > threads.LIMITS.body) {
    throw new AquaMarkError("body_too_long", `the comment is over ${threads.LIMITS.body} characters`);
  }
  return body;
}

function checkToken(token: unknown): string {
  if (typeof token !== "string" || !markers.isToken(token)) throw new AquaMarkError("invalid_token", "not a well-formed thread token");
  return token;
}

/** True for a file the format does not apply to (spec 3): a name ending in `.mdx`, any case. */
export const isUnsupportedDocument: (path: string) => boolean = core.isUnsupportedDocument;

// ---------------------------------------------------------------------------
// The sidecar
// ---------------------------------------------------------------------------

/** The sidecar lookup of spec 6.3, refusing to go on when it is ambiguous. */
export const lookupSidecar: (store: FileStore, docPath: string) => Promise<SidecarRef | null> = core.lookupSidecar;

/**
 * The conflict copies a sync tool left beside `comments.jsonl`: every other
 * file in the `comments/` folder whose name starts with `comments` and ends in
 * `.jsonl`, as in `comments (copy 2).jsonl`. Paths, sorted.
 */
export const conflictCopies: (store: FileStore, sidecar: SidecarRef) => Promise<string[]> = threads.conflictCopies;

/** What a sidecar holds, read for display or before a write. */
export interface SidecarState {
  sidecar: SidecarRef | null;
  folded: FoldResult;
  /** Conflict copies found beside `comments.jsonl`. */
  copies: string[];
}

/**
 * Read a sidecar's threads. When conflict copies exist, the threads are those
 * of their merge (spec 8.3); nothing is written.
 */
export async function readSidecar(store: FileStore, sidecar: SidecarRef | null): Promise<SidecarState> {
  if (!sidecar) return { sidecar, folded: threads.fold(""), copies: [] };
  return { sidecar, ...(await threads.readMergedThreads(store, sidecar)) };
}

/**
 * Merge conflict copies into `comments.jsonl` (spec 8.3) by appending, byte
 * for byte, each line of a copy whose `id` the file does not hold, in the
 * order of the merge. Lines already in the file are never changed or moved,
 * and copies are left where they are. Returns how many lines were appended.
 */
export const mergeConflictCopies: (store: FileStore, sidecar: SidecarRef) => Promise<number> = threads.mergeConflictCopies;

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/** Core's environment for an action: the plugin's store, writer, clock and random source, merging conflict copies. */
function coreEnv(env: ReviewEnv): core.ReviewEnv {
  return { store: env.store, writer: env.writer, now: env.now, random: env.random, conflictCopies: "merge" };
}

/**
 * Comment on `range` of the note: wrap it in comment markers (spec 5 decides
 * where exactly), then append an `anchor` line and a `comment` line. Refuses
 * `actor_required`, `unsupported_document`, `ambiguous_sidecar` and core's
 * placement refusals.
 */
export async function addComment(env: ReviewEnv, target: DocumentTarget, range: Range, body: string): Promise<WriteResult> {
  const actor = toActor(env.actorName);
  const text = checkBody(body, true) as string;
  return core.addComment(coreEnv(env), target, actor, range, text);
}

/** Reply to a thread: append a `comment` line. People write without `via`, so no claim holds a reply back. */
export async function reply(env: ReviewEnv, target: DocumentTarget, token: string, body: string): Promise<WriteResult> {
  const actor = toActor(env.actorName);
  const text = checkBody(body, true) as string;
  return core.reply(coreEnv(env), target, actor, checkToken(token), text);
}

/** Resolve a thread: append a `resolve` line. Markers stay. A resolved thread is left alone. */
export async function resolve(env: ReviewEnv, target: DocumentTarget, token: string): Promise<WriteResult> {
  const actor = toActor(env.actorName);
  return core.resolve(coreEnv(env), target, actor, checkToken(token));
}

/** Reopen a thread: append a `reopen` line. An open thread is left alone. */
export async function reopen(env: ReviewEnv, target: DocumentTarget, token: string): Promise<WriteResult> {
  const actor = toActor(env.actorName);
  return core.reopen(coreEnv(env), target, actor, checkToken(token));
}

/**
 * Suggest replacing the text in `range` with `replacement`: a replacement, a
 * deletion when `replacement` is empty, an insertion when `range` is empty.
 * Appends an `anchor` line, then a `comment` line when `body` is given.
 * Refuses `actor_required`, `unsupported_document`, `ambiguous_sidecar` and
 * core's placement refusals.
 */
export async function addSuggestion(
  env: ReviewEnv,
  target: DocumentTarget,
  range: Range,
  replacement: string,
  body?: string | null,
): Promise<WriteResult> {
  const actor = toActor(env.actorName);
  const text = checkBody(body, false);
  return core.addSuggestion(coreEnv(env), target, actor, range, replacement, text);
}

/**
 * Accept a suggestion: apply it (spec 4.4), then append an `accept` line and,
 * if the thread was open, a `resolve` line. Refuses `already_decided`,
 * `not_a_suggestion`, `detached` and `stale_document`.
 */
export async function accept(env: ReviewEnv, target: DocumentTarget, token: string): Promise<WriteResult> {
  const actor = toActor(env.actorName);
  return core.accept(coreEnv(env), target, actor, checkToken(token));
}

/** Reject a suggestion: the reverse of `accept`, recording a `reject` line. */
export async function reject(env: ReviewEnv, target: DocumentTarget, token: string): Promise<WriteResult> {
  const actor = toActor(env.actorName);
  return core.reject(coreEnv(env), target, actor, checkToken(token));
}

/**
 * The thread at `offset` in `doc`: the innermost marker pair whose span,
 * markers included, holds it. Null when there is none.
 */
export function threadAt(doc: string, offset: number): string | null {
  let best: { token: string; size: number } | null = null;
  for (const seg of markers.scan(doc).segments) {
    if (seg.start <= offset && offset <= seg.end) {
      const size = seg.end - seg.start;
      if (!best || size < best.size) best = { token: seg.token, size };
    }
  }
  return best?.token ?? null;
}

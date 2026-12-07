// SPDX-License-Identifier: MIT
/**
 * Comments and suggestions on one note, end to end through the note and its
 * sidecar: comment on a range, reply, resolve, reopen, suggest a change to a
 * range, accept and reject.
 *
 * This is pure logic over a core `FileStore` and the note's text. It writes
 * the same thread lines as the command line does for each action, in the same
 * order: the note first, then the lines, and the note is put back when the
 * lines cannot be written. The note itself is changed by the host through a
 * `DocumentWriter`, so the active note is edited in its editor (and undo
 * works) and any other note through the vault.
 *
 * Lines are only appended (spec 8.1). Lines of unknown kind, and unknown
 * keys, are never rewritten. Errors carry a stable `code` and never hold note
 * text, comment bodies or names.
 */
import {
  AquaMarkError,
  markers,
  placement,
  threads,
  type Actor,
  type FileStore,
  type FoldResult,
  type FoldedThread,
  type MarkerScan,
  type Range,
  type SidecarRef,
  type ThreadShape,
} from "@aquamark/core";
import { withDocument } from "./store";
import { clip, headingAt } from "./text";

/**
 * What a note edit does, for a host that applies it through an editor
 * extension's own commands: the same inputs core was given here.
 */
export type EditOp =
  | { kind: "comment"; range: Range; token: string }
  | { kind: "suggest"; range: Range; replacement: string; token: string }
  | { kind: "accept" | "reject"; token: string };

/** A change to a note: its whole text before and after, and the operation that made it. */
export interface DocumentEdit {
  /** The note, as a vault path. */
  path: string;
  before: string;
  after: string;
  op?: EditOp;
}

/**
 * How the host changes a note. `apply` refuses with `stale_document` when the
 * note no longer holds `before` (spec 8.5). `rollback` puts `before` back only
 * if the note still holds exactly `after`, and never throws.
 */
export interface DocumentWriter {
  apply(edit: DocumentEdit): Promise<void>;
  rollback(edit: DocumentEdit): Promise<void>;
}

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
export interface DocumentTarget {
  path: string;
  text: string;
}

/** The result of every action. */
export interface WriteResult {
  doc: string;
  thread: string;
  /** The sidecar folder, or null only when nothing was written and there is none. */
  sidecar: string | null;
  /** Ids of the lines appended, in order. Empty when nothing needed to change. */
  lines: string[];
  documentChanged: boolean;
  status: "open" | "resolved";
  /** For a new thread, or a decided suggestion, its shape. */
  shape?: ThreadShape;
}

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
export function isUnsupportedDocument(path: string): boolean {
  return /\.mdx$/i.test(path);
}

function refuseUnsupportedDocument(path: string): void {
  if (isUnsupportedDocument(path)) {
    throw new AquaMarkError("unsupported_document", `${path} is not a Markdown document; no marker is written into it`);
  }
}

// ---------------------------------------------------------------------------
// The sidecar
// ---------------------------------------------------------------------------

/** The sidecar lookup of spec 6.3, refusing to go on when it is ambiguous. */
export async function lookupSidecar(store: FileStore, docPath: string): Promise<SidecarRef | null> {
  const found = await threads.findSidecar(store, docPath);
  if (found.status === "ambiguous_sidecar") {
    throw new AquaMarkError("ambiguous_sidecar", `${found.candidates.length} sidecars qualify for ${docPath}; a person must choose`);
  }
  return found.status === "found" ? found.sidecar : null;
}

function folderOf(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

/**
 * The conflict copies a sync tool left beside `comments.jsonl`: every other
 * file in the `comments/` folder whose name starts with `comments` and ends in
 * `.jsonl`, as in `comments (copy 2).jsonl`. Paths, sorted.
 */
export async function conflictCopies(store: FileStore, sidecar: SidecarRef): Promise<string[]> {
  const dir = folderOf(sidecar.commentsPath);
  const names = (await store.list(dir)) ?? [];
  const out: string[] = [];
  for (const name of names) {
    if (name === "comments.jsonl" || !name.startsWith("comments") || !name.endsWith(".jsonl")) continue;
    const path = `${dir}/${name}`;
    if (!(await store.isDirectory(path))) out.push(path);
  }
  return out;
}

/** A file's text when it exists and is within the bound of spec 7.5; null otherwise. */
async function readBounded(store: FileStore, path: string): Promise<string | null> {
  const size = await store.size(path);
  if (size === null || size > threads.LIMITS.fileBytes) return null;
  return store.readText(path);
}

/** The text of `comments.jsonl`, or "" when missing. Throws `file_too_large` (spec 7.5). */
async function readComments(store: FileStore, sidecar: SidecarRef): Promise<string> {
  const size = await store.size(sidecar.commentsPath);
  if (size === null) return "";
  if (size > threads.LIMITS.fileBytes) {
    throw new AquaMarkError("file_too_large", `${sidecar.commentsPath} is over ${threads.LIMITS.fileBytes} bytes`);
  }
  return (await store.readText(sidecar.commentsPath)) ?? "";
}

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
  const main = await readComments(store, sidecar);
  const copies = await conflictCopies(store, sidecar);
  let merged = main;
  for (const copy of copies) {
    const text = await readBounded(store, copy);
    if (text !== null) merged = threads.mergeCopies(merged, text);
  }
  return { sidecar, folded: threads.fold(merged), copies };
}

/** The id of a raw line, when it is a JSON object with a string `id` and a valid `ts`; else null. */
function orderedId(raw: string): string | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  if (typeof o.id !== "string" || o.id === "" || typeof o.ts !== "string") return null;
  return threads.parseTimestamp(o.ts) ? o.id : null;
}

function rawLines(text: string): string[] {
  return threads.parseLines(text).map((p) => p.raw);
}

/**
 * Append one line, exactly as given, with read-back (spec 8.2). The same steps
 * as core's `appendLine`, for a line that must keep its bytes. Returns false
 * when the line was already there.
 */
async function appendRaw(store: FileStore, path: string, raw: string): Promise<boolean> {
  let text = (await readBounded(store, path)) ?? "";
  if (rawLines(text).includes(raw)) return false;
  for (let attempt = 0; attempt < 2; attempt++) {
    const chunk = (text !== "" && !text.endsWith("\n") ? "\n" : "") + raw + "\n";
    if (threads.utf8Length(text) + threads.utf8Length(chunk) > threads.LIMITS.fileBytes) {
      throw new AquaMarkError("file_too_large", `${path} would exceed its size bound`);
    }
    await store.appendText(path, chunk);
    text = (await readBounded(store, path)) ?? "";
    if (rawLines(text).includes(raw)) return true;
  }
  throw new AquaMarkError("not_confirmed", `a merged line could not be confirmed in ${path}`);
}

/**
 * Merge conflict copies into `comments.jsonl` (spec 8.3) by appending, byte
 * for byte, each line of a copy whose `id` the file does not hold, in the
 * order of the merge: by `ts`, ties broken by `id`. Lines already in the file
 * are never changed or moved, and copies are left where they are, since
 * another writer may still be reading them. Lines without an id or a valid
 * time are not carried over. Returns how many lines were appended.
 */
export async function mergeConflictCopies(store: FileStore, sidecar: SidecarRef): Promise<number> {
  const copies = await conflictCopies(store, sidecar);
  let added = 0;
  for (const copy of copies) {
    const other = await readBounded(store, copy);
    if (other === null) continue;
    const main = await readComments(store, sidecar);
    const have = new Set(rawLines(main).map(orderedId).filter((id): id is string => id !== null));
    for (const raw of rawLines(threads.mergeCopies(main, other))) {
      const id = orderedId(raw);
      if (id === null || have.has(id)) continue;
      if (await appendRaw(store, sidecar.commentsPath, raw)) added++;
      have.add(id);
    }
  }
  return added;
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** The fields of a new line, without `id`, `ts`, `thread` and `actor`. */
type LineFields = { kind: string } & Record<string, unknown>;

/**
 * Append lines in order, each with read-back (spec 8.2). Returns their ids.
 * Throws `not_confirmed`, `file_too_large` or `invalid_line` when one cannot
 * be confirmed; lines before it stay, as the file is append-only.
 */
async function appendLines(env: ReviewEnv, store: FileStore, sidecar: SidecarRef, thread: string, actor: Actor, fields: LineFields[]): Promise<string[]> {
  const ids: string[] = [];
  for (const f of fields) {
    const line = threads.createLine({ ...f, thread, actor }, nowOf(env), env.random);
    const result = await threads.appendLine(store, sidecar, line);
    if (!result.ok) {
      const what =
        result.error === "file_too_large"
          ? `${sidecar.commentsPath} would exceed its size bound`
          : result.error === "invalid_line"
            ? "the line breaks the rules of spec 7"
            : `the line could not be confirmed in ${sidecar.commentsPath}`;
      throw new AquaMarkError(result.error, what);
    }
    ids.push(line.id);
  }
  return ids;
}

function nowOf(env: ReviewEnv): Date {
  return env.now ? env.now() : new Date();
}

/** A thread token that appears neither in the note nor among the sidecar's threads. */
function mintThreadToken(env: ReviewEnv, doc: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (;;) {
    const token = markers.mintToken(markers.DEFAULT_TOKEN_LENGTH, env.random);
    if (!used.has(token) && !doc.includes(token)) return token;
  }
}

/** The anchor line's fields for a new thread. */
function anchorFields(original: string, at: number, quote: string, shape: ThreadShape): LineFields {
  return {
    kind: "anchor",
    quote: clip(markers.strip(quote), threads.LIMITS.quote),
    heading: clip(headingAt(original, at), threads.LIMITS.heading),
    shape,
  };
}

/** One action on one note: its store sees the note as the action last left it. */
interface Session {
  env: ReviewEnv;
  doc: string;
  store: FileStore;
  /** The note's text as this action knows it. */
  current: string;
}

function open(env: ReviewEnv, target: DocumentTarget): Session {
  const doc = threads.normalizePath(target.path);
  if (typeof target.text !== "string") throw new AquaMarkError("not_found", `${doc} could not be read`);
  const session: Session = { env, doc, store: env.store, current: target.text };
  session.store = withDocument(env.store, doc, () => session.current);
  return session;
}

/**
 * Write the planned note, then the thread's lines. When the lines cannot be
 * written, the note is put back if nobody changed it since.
 */
async function commitThread(
  s: Session,
  next: string | null,
  token: string,
  actor: Actor,
  lines: LineFields[],
  op?: EditOp,
): Promise<{ sidecar: SidecarRef; ids: string[] }> {
  const original = s.current;
  const edit: DocumentEdit = { path: s.doc, before: original, after: next ?? original };
  if (op) edit.op = op;
  if (next !== null) {
    await s.env.writer.apply(edit);
    s.current = next;
  }
  try {
    const sidecar = await threads.ensureSidecar(s.store, s.doc);
    const ids = await appendLines(s.env, s.store, sidecar, token, actor, lines);
    return { sidecar, ids };
  } catch (err) {
    if (next !== null) {
      await s.env.writer.rollback(edit);
      s.current = original;
    }
    throw err;
  }
}

/** Find the sidecar, merge conflict copies into it, and fold its threads. */
async function loadSidecar(s: Session): Promise<SidecarState> {
  const sidecar = await lookupSidecar(s.store, s.doc);
  if (sidecar) await mergeConflictCopies(s.store, sidecar);
  return readSidecar(s.store, sidecar);
}

interface ThreadContext {
  state: SidecarState;
  scanned: MarkerScan;
  thread: FoldedThread | undefined;
}

async function loadThread(s: Session, token: string): Promise<ThreadContext> {
  const state = await loadSidecar(s);
  const scanned = markers.scan(s.current);
  const thread = state.folded.threads.find((t) => t.token === token);
  if (!thread && !scanned.tokens.includes(token)) {
    throw new AquaMarkError("thread_not_found", `no thread with this token in ${s.doc}`);
  }
  return { state, scanned, thread };
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * Comment on `range` of the note: wrap it in comment markers (spec 5 decides
 * where exactly), then append an `anchor` line and a `comment` line. Refuses
 * `actor_required`, `unsupported_document`, `ambiguous_sidecar` and core's
 * placement refusals.
 */
export async function addComment(env: ReviewEnv, target: DocumentTarget, range: Range, body: string): Promise<WriteResult> {
  const actor = toActor(env.actorName);
  const text = checkBody(body, true) as string;
  refuseUnsupportedDocument(target.path);
  const s = open(env, target);
  const original = s.current;
  const state = await loadSidecar(s);
  const token = mintThreadToken(env, original, state.folded.threads.map((t) => t.token));
  const placed = placement.addComment(original, range, token);
  const shape: ThreadShape = placed.range.start === placed.range.end ? "point" : "comment";
  const quote = placed.text.slice(placed.range.start, placed.range.end);
  const lines: LineFields[] = [anchorFields(original, range.start, quote, shape), { kind: "comment", body: text }];
  const op: EditOp = { kind: "comment", range: { start: range.start, end: range.end }, token };
  const result = await commitThread(s, placed.text, token, actor, lines, op);
  return { doc: s.doc, thread: token, sidecar: result.sidecar.dir, lines: result.ids, documentChanged: true, status: "open", shape };
}

/** Reply to a thread: append a `comment` line. People write without `via`, so no claim holds a reply back. */
export async function reply(env: ReviewEnv, target: DocumentTarget, token: string, body: string): Promise<WriteResult> {
  const actor = toActor(env.actorName);
  const text = checkBody(body, true) as string;
  const t = checkToken(token);
  const s = open(env, target);
  const ctx = await loadThread(s, t);
  const result = await commitThread(s, null, t, actor, [{ kind: "comment", body: text }]);
  return { doc: s.doc, thread: t, sidecar: result.sidecar.dir, lines: result.ids, documentChanged: false, status: ctx.thread?.status ?? "open" };
}

async function setStatus(env: ReviewEnv, target: DocumentTarget, token: string, to: "open" | "resolved"): Promise<WriteResult> {
  const actor = toActor(env.actorName);
  const t = checkToken(token);
  const s = open(env, target);
  const ctx = await loadThread(s, t);
  const from = ctx.thread?.status ?? "open";
  if (from === to) {
    return { doc: s.doc, thread: t, sidecar: ctx.state.sidecar?.dir ?? null, lines: [], documentChanged: false, status: to };
  }
  const result = await commitThread(s, null, t, actor, [{ kind: to === "resolved" ? "resolve" : "reopen" }]);
  return { doc: s.doc, thread: t, sidecar: result.sidecar.dir, lines: result.ids, documentChanged: false, status: to };
}

/** Resolve a thread: append a `resolve` line. Markers stay. A resolved thread is left alone. */
export function resolve(env: ReviewEnv, target: DocumentTarget, token: string): Promise<WriteResult> {
  return setStatus(env, target, token, "resolved");
}

/** Reopen a thread: append a `reopen` line. An open thread is left alone. */
export function reopen(env: ReviewEnv, target: DocumentTarget, token: string): Promise<WriteResult> {
  return setStatus(env, target, token, "open");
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
  refuseUnsupportedDocument(target.path);
  if (typeof replacement !== "string") throw new AquaMarkError("invalid_replacement", "the replacement is not text");
  const s = open(env, target);
  const original = s.current;
  const state = await loadSidecar(s);
  const token = mintThreadToken(env, original, state.folded.threads.map((t) => t.token));
  const placed = placement.addSuggestion(original, range, replacement, token);
  const shaped = markers.shape(placed.text, token);
  if (!shaped) throw new AquaMarkError("placement_failed", "the suggestion could not be placed");
  const quote = shaped.kind === "insert" ? shaped.inserted : shaped.deleted;
  const lines: LineFields[] = [anchorFields(original, range.start, quote, shaped.kind)];
  if (text !== null) lines.push({ kind: "comment", body: text });
  const op: EditOp = { kind: "suggest", range: { start: range.start, end: range.end }, replacement, token };
  const result = await commitThread(s, placed.text, token, actor, lines, op);
  return { doc: s.doc, thread: token, sidecar: result.sidecar.dir, lines: result.ids, documentChanged: true, status: "open", shape: shaped.kind };
}

async function decide(env: ReviewEnv, target: DocumentTarget, token: string, kind: "accept" | "reject"): Promise<WriteResult> {
  const actor = toActor(env.actorName);
  const t = checkToken(token);
  const s = open(env, target);
  const ctx = await loadThread(s, t);
  if (ctx.thread?.decision) throw new AquaMarkError("already_decided", "this suggestion was already decided");
  const shaped = markers.shape(s.current, t);
  if (!shaped) {
    if (ctx.scanned.tokens.includes(t)) throw new AquaMarkError("not_a_suggestion", "this thread is not a suggestion");
    throw new AquaMarkError("detached", "this suggestion's markers are no longer in the note");
  }
  const next = kind === "accept" ? markers.accept(s.current, t) : markers.reject(s.current, t);
  if (next === null) throw new AquaMarkError("not_a_suggestion", "this thread is not a suggestion");
  const lines: LineFields[] = [{ kind, shape: shaped.kind }];
  if ((ctx.thread?.status ?? "open") === "open") lines.push({ kind: "resolve" });
  const result = await commitThread(s, next, t, actor, lines, { kind, token: t });
  return { doc: s.doc, thread: t, sidecar: result.sidecar.dir, lines: result.ids, documentChanged: true, status: "resolved", shape: shaped.kind };
}

/**
 * Accept a suggestion: apply it (spec 4.4), then append an `accept` line and,
 * if the thread was open, a `resolve` line. Refuses `already_decided`,
 * `not_a_suggestion`, `detached` and `stale_document`.
 */
export function accept(env: ReviewEnv, target: DocumentTarget, token: string): Promise<WriteResult> {
  return decide(env, target, token, "accept");
}

/** Reject a suggestion: the reverse of `accept`, recording a `reject` line. */
export function reject(env: ReviewEnv, target: DocumentTarget, token: string): Promise<WriteResult> {
  return decide(env, target, token, "reject");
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

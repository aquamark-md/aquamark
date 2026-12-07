// SPDX-License-Identifier: MIT
/**
 * Review actions, end to end through a document and its sidecar: comment on
 * a range, reply, resolve, reopen, suggest a change, accept and reject.
 *
 * Each action plans the document's new text with `placement` and `markers`,
 * hands it to a `DocumentWriter`, then appends the thread's lines with
 * read-back (spec 8.2). When the lines cannot be written, the document is put
 * back if nobody changed it since. A tool that edits files writes through
 * `storeWriter`; a host with an editor can apply the same edit there instead.
 *
 * Every tool built on these writes the same bytes for the same input. The
 * text helpers that fill in an `anchor` line are exported too.
 *
 * Nothing here logs, and no error message carries document text, a body or a
 * name (spec 12.6).
 */
import {
  AquaMarkError,
  type Actor,
  type FileStore,
  type FoldResult,
  type FoldedThread,
  type MarkerScan,
  type Range,
  type SidecarRef,
  type ThreadLine,
  type ThreadShape,
} from "../types.js";
import { accept as acceptMarkers, DEFAULT_TOKEN_LENGTH, isToken, mintToken, reject as rejectMarkers, scan, shape, strip } from "../markers/index.js";
import { addComment as placeComment, addSuggestion as placeSuggestion } from "../placement/index.js";
import {
  LIMITS,
  appendLine,
  codePointLength,
  createLine,
  ensureSidecar,
  findSidecar,
  fold,
  mayAnswer,
  mergeConflictCopies,
  normalizePath,
  readMergedThreads,
  readThreads,
  withDocument,
} from "../threads/index.js";

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

/** Cut `s` to at most `max` Unicode code points. */
export function clip(s: string, max: number): string {
  const points = [...s];
  return points.length <= max ? s : points.slice(0, max).join("");
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;

/**
 * The text of the nearest heading above `offset`, with markers removed and
 * trimmed, or `""` when there is none. ATX and setext headings count;
 * headings inside fenced code blocks do not. This is what an `anchor` line's
 * `heading` holds (spec 7.2), before `clip`.
 */
export function headingAt(doc: string, offset: number): string {
  const lines = doc.slice(0, offset).split("\n");
  // The line `offset` is on counts only up to `offset`, so a heading starts above it.
  lines.pop();
  let fence: { char: string; len: number } | null = null;
  let heading = "";
  let prev: string | null = null;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (fence) {
      const m = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
      if (m && m[1]![0] === fence.char && m[1]!.length >= fence.len) fence = null;
      prev = null;
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open && !(open[1]![0] === "`" && open[2]!.includes("`"))) {
      fence = { char: open[1]![0]!, len: open[1]!.length };
      prev = null;
      continue;
    }
    const atx = ATX.exec(line);
    if (atx) {
      heading = atx[2] ?? "";
      prev = null;
      continue;
    }
    if (prev !== null && SETEXT.test(line)) {
      heading = prev;
      prev = null;
      continue;
    }
    prev = line.trim() === "" ? null : line.trim();
  }
  return strip(heading).trim();
}

/** Anything spelled like a marker, recognised or not, with its guard (spec 4.6). */
const MARKER_TEXT = /(?:&#8288;|⁠)?<!--\/?mica:(?:c|s\+|s-|s):[A-Za-z0-9_-]{6,32}-->/g;

/**
 * The range of the `occurrence`-th appearance (from 1) of `quote` in `doc`,
 * as raw document text. An appearance that starts or ends inside a marker's
 * own characters, its guard included, is not counted: markers are not
 * document text.
 *
 * Throws `invalid_quote` for an empty quote, `invalid_occurrence` for an
 * occurrence that is not a whole number from 1, `quote_not_found` when the
 * quote does not appear, and `occurrence_not_found` when it appears fewer
 * times than asked.
 */
export function findQuote(doc: string, quote: string, occurrence = 1): Range {
  if (typeof quote !== "string" || quote === "") throw new AquaMarkError("invalid_quote", "the quote is empty");
  if (!Number.isInteger(occurrence) || occurrence < 1) throw new AquaMarkError("invalid_occurrence", "the occurrence must be a whole number from 1");
  const inMarker: Range[] = [...doc.matchAll(MARKER_TEXT)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  const cuts = (p: number): boolean => inMarker.some((m) => m.start < p && p < m.end);
  let seen = 0;
  for (let at = doc.indexOf(quote); at >= 0; at = doc.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    if (cuts(at) || cuts(end)) continue;
    seen++;
    if (seen === occurrence) return { start: at, end };
  }
  if (seen === 0) throw new AquaMarkError("quote_not_found", "the quote does not appear in the document");
  throw new AquaMarkError("occurrence_not_found", `the quote appears ${seen} time${seen === 1 ? "" : "s"}, fewer than asked`);
}

/**
 * True for a file the format does not apply to (spec 3): one whose name ends
 * in `.mdx`, in any letter case. Its syntax does not accept HTML comments.
 */
export function isUnsupportedDocument(path: string): boolean {
  return /\.mdx$/i.test(path);
}

// ---------------------------------------------------------------------------
// Writing documents
// ---------------------------------------------------------------------------

/**
 * What a document edit does, for a host that applies it through an editor's
 * own commands: the same inputs `placement` and `markers` were given.
 */
export type EditOp =
  | { kind: "comment"; range: Range; token: string }
  | { kind: "suggest"; range: Range; replacement: string; token: string }
  | { kind: "accept" | "reject"; token: string };

/** A change to a document: its whole text before and after, and the operation that made it. */
export interface DocumentEdit {
  /** The document, as a tree path. */
  path: string;
  before: string;
  after: string;
  op?: EditOp;
}

/**
 * How a document is changed. `apply` refuses with `stale_document` when the
 * document no longer holds `before` (spec 8.5). `rollback` puts `before` back
 * only if the document still holds exactly `after`, and never throws.
 */
export interface DocumentWriter {
  apply(edit: DocumentEdit): Promise<void>;
  rollback(edit: DocumentEdit): Promise<void>;
}

/**
 * A `DocumentWriter` over a store: re-read the document just before writing
 * it and refuse with `stale_document` when it is no longer what the edit was
 * planned from (spec 8.5).
 */
export function storeWriter(store: FileStore): DocumentWriter {
  return {
    async apply(edit) {
      if ((await store.readText(edit.path)) !== edit.before) {
        throw new AquaMarkError("stale_document", `${edit.path} changed after the edit was planned; nothing was written`);
      }
      await store.writeText(edit.path, edit.after);
    },
    async rollback(edit) {
      try {
        if ((await store.readText(edit.path)) === edit.after) await store.writeText(edit.path, edit.before);
      } catch {
        // The original failure is what the caller reports.
      }
    },
  };
}

// ---------------------------------------------------------------------------
// The environment
// ---------------------------------------------------------------------------

/** What every action needs. */
export interface ReviewEnv {
  /** The tree: documents and their sidecars. */
  store: FileStore;
  /** How documents are changed. Defaults to `storeWriter(store)`. */
  writer?: DocumentWriter;
  /** The clock for line times. Defaults to the system clock. */
  now?: () => Date;
  /** Random bytes for tokens and ids. Defaults to the platform's generator. */
  random?: (n: number) => Uint8Array;
  /**
   * What to do with conflict copies beside `comments.jsonl` (spec 8.3).
   * `merge`, the default: before an action reads the threads, append the
   * copies' missing lines (`mergeConflictCopies`) and read the merge
   * (`readMergedThreads`). `ignore`: read `comments.jsonl` alone.
   */
  conflictCopies?: "merge" | "ignore";
}

/** The document an action works on: its tree path and the text it was read as. */
export interface DocumentTarget {
  path: string;
  text: string;
}

/** The result of every action. */
export interface WriteResult {
  /** The document, as a normalized tree path. */
  doc: string;
  /** The thread's token. */
  thread: string;
  /** The sidecar folder, or null only when nothing was written and there is none. */
  sidecar: string | null;
  /** Ids of the lines appended, in order. Empty when nothing needed to change. */
  lines: string[];
  /** True when the document's text was changed. */
  documentChanged: boolean;
  /** The thread's status after the action. */
  status: "open" | "resolved";
  /** For a new thread, or a decided suggestion, its shape. */
  shape?: ThreadShape;
}

/** The fields of a new line, without `id`, `ts`, `thread` and `actor`. */
export type LineFields = { kind: string } & Record<string, unknown>;

function nowOf(env: Pick<ReviewEnv, "now">): Date {
  return env.now ? env.now() : new Date();
}

/** The sidecar lookup of spec 6.3, refusing with `ambiguous_sidecar` when more than one qualifies. Null when there is none. */
export async function lookupSidecar(store: FileStore, docPath: string): Promise<SidecarRef | null> {
  const found = await findSidecar(store, docPath);
  if (found.status === "ambiguous_sidecar") {
    throw new AquaMarkError("ambiguous_sidecar", `${found.candidates.length} sidecars qualify for ${docPath}; a person must choose`);
  }
  return found.status === "found" ? found.sidecar : null;
}

/** A new thread token that appears neither in `doc` nor among `taken`. */
export function mintThreadToken(doc: string, taken: Iterable<string>, random?: (n: number) => Uint8Array): string {
  const used = new Set(taken);
  for (;;) {
    const token = mintToken(DEFAULT_TOKEN_LENGTH, random);
    if (!used.has(token) && !doc.includes(token)) return token;
  }
}

/**
 * Append lines to a sidecar in order, each with read-back (spec 8.2), and
 * return their ids. Each line gets a fresh `id` and the time from `env.now`.
 * Throws `not_confirmed`, `file_too_large` or `invalid_line` when one cannot
 * be confirmed; lines before it stay, as the file is append-only.
 */
export async function appendLines(
  env: Pick<ReviewEnv, "store" | "now" | "random">,
  sidecar: SidecarRef,
  thread: string,
  actor: Actor,
  fields: LineFields[],
): Promise<string[]> {
  const ids: string[] = [];
  for (const f of fields) {
    const line = createLine({ ...f, thread, actor } as Parameters<typeof createLine>[0], nowOf(env), env.random);
    const result = await appendLine(env.store, sidecar, line as ThreadLine);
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

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

function checkActor(actor: Actor): Actor {
  if (typeof actor !== "object" || actor === null || typeof actor.name !== "string" || actor.name.trim() === "") {
    throw new AquaMarkError("actor_required", "a write needs an actor name");
  }
  if (actor.via !== undefined && typeof actor.via !== "string") throw new AquaMarkError("invalid_actor", "the agent name is not text");
  return actor;
}

function checkBody(body: unknown, required: boolean): string | null {
  if (body === undefined || body === null) {
    if (required) throw new AquaMarkError("body_required", "a comment needs a body");
    return null;
  }
  if (typeof body !== "string" || body.trim() === "") throw new AquaMarkError("body_required", "the body is empty");
  if (codePointLength(body) > LIMITS.body) throw new AquaMarkError("body_too_long", `the body is over ${LIMITS.body} characters`);
  return body;
}

function checkToken(token: unknown): string {
  if (typeof token !== "string" || !isToken(token)) throw new AquaMarkError("invalid_token", "not a well-formed thread token");
  return token;
}

function refuseUnsupportedDocument(path: string): void {
  if (isUnsupportedDocument(path)) {
    throw new AquaMarkError("unsupported_document", `${path} is not a Markdown document; no marker is written into it`);
  }
}

// ---------------------------------------------------------------------------
// The sequence
// ---------------------------------------------------------------------------

/** One action on one document. Its store sees the document as the action last left it. */
interface Session {
  env: ReviewEnv;
  doc: string;
  store: FileStore;
  writer: DocumentWriter;
  /** The document's text as this action knows it. */
  current: string;
}

function open(env: ReviewEnv, target: DocumentTarget): Session {
  const doc = normalizePath(target.path);
  if (typeof target.text !== "string") throw new AquaMarkError("not_found", `${doc} could not be read`);
  const session: Session = { env, doc, store: env.store, writer: env.writer ?? storeWriter(env.store), current: target.text };
  session.store = withDocument(env.store, doc, () => session.current);
  return session;
}

/** The sidecar and its threads, conflict copies merged first unless the env says to ignore them. */
interface SidecarState {
  sidecar: SidecarRef | null;
  folded: FoldResult;
}

async function loadSidecar(s: Session): Promise<SidecarState> {
  const sidecar = await lookupSidecar(s.store, s.doc);
  if (!sidecar) return { sidecar, folded: fold("") };
  if (s.env.conflictCopies === "ignore") return { sidecar, folded: await readThreads(s.store, sidecar) };
  await mergeConflictCopies(s.store, sidecar);
  return { sidecar, folded: (await readMergedThreads(s.store, sidecar)).folded };
}

interface ThreadContext {
  state: SidecarState;
  scanned: MarkerScan;
  thread: FoldedThread | undefined;
}

/** The sidecar and one thread; refuses `thread_not_found` when neither the sidecar nor the document knows the token. */
async function loadThread(s: Session, token: string): Promise<ThreadContext> {
  const state = await loadSidecar(s);
  const scanned = scan(s.current);
  const thread = state.folded.threads.find((t) => t.token === token);
  if (!thread && !scanned.tokens.includes(token)) {
    throw new AquaMarkError("thread_not_found", `no thread with this token in ${s.doc}`);
  }
  return { state, scanned, thread };
}

/**
 * Write the planned document, then the thread's lines. When the lines cannot
 * be written, the document is put back if nobody changed it since.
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
    await s.writer.apply(edit);
    s.current = next;
  }
  try {
    const sidecar = await ensureSidecar(s.store, s.doc);
    const ids = await appendLines({ store: s.store, now: s.env.now, random: s.env.random }, sidecar, token, actor, lines);
    return { sidecar, ids };
  } catch (err) {
    if (next !== null) {
      await s.writer.rollback(edit);
      s.current = original;
    }
    throw err;
  }
}

/** The anchor line's fields for a new thread. */
function anchorFields(original: string, at: number, quote: string, kind: ThreadShape): LineFields {
  return {
    kind: "anchor",
    quote: clip(strip(quote), LIMITS.quote),
    heading: clip(headingAt(original, at), LIMITS.heading),
    shape: kind,
  };
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

/**
 * Comment on `range` of the document: wrap it in comment markers (spec 5
 * decides where exactly), then append an `anchor` line and a `comment` line.
 * An empty range makes a point comment. Refuses `unsupported_document`
 * before anything is read, `ambiguous_sidecar`, `stale_document`, and the
 * refusals of `placement.addComment`.
 */
export async function addComment(env: ReviewEnv, target: DocumentTarget, actor: Actor, range: Range, body: string): Promise<WriteResult> {
  refuseUnsupportedDocument(target.path);
  const who = checkActor(actor);
  const text = checkBody(body, true) as string;
  const s = open(env, target);
  const original = s.current;
  const state = await loadSidecar(s);
  const token = mintThreadToken(original, state.folded.threads.map((t) => t.token), env.random);
  const placed = placeComment(original, range, token);
  const kind: ThreadShape = placed.range.start === placed.range.end ? "point" : "comment";
  const quote = placed.text.slice(placed.range.start, placed.range.end);
  const lines: LineFields[] = [anchorFields(original, range.start, quote, kind), { kind: "comment", body: text }];
  const op: EditOp = { kind: "comment", range: { start: range.start, end: range.end }, token };
  const result = await commitThread(s, placed.text, token, who, lines, op);
  return { doc: s.doc, thread: token, sidecar: result.sidecar.dir, lines: result.ids, documentChanged: true, status: "open", shape: kind };
}

/**
 * Reply to a thread: append a `comment` line. An actor with `via` (an agent)
 * is refused with `claimed` while another actor holds a live claim on one of
 * the thread's comments (spec 8.4); a person is never held back.
 */
export async function reply(env: ReviewEnv, target: DocumentTarget, actor: Actor, token: string, body: string): Promise<WriteResult> {
  const who = checkActor(actor);
  const text = checkBody(body, true) as string;
  const t = checkToken(token);
  const s = open(env, target);
  const ctx = await loadThread(s, t);
  if (who.via !== undefined && ctx.thread) {
    const now = nowOf(env);
    const thread = ctx.thread;
    if (thread.comments.some((c) => !mayAnswer(thread, c.id, who, now))) {
      throw new AquaMarkError("claimed", "another actor holds a live claim on this thread");
    }
  }
  const result = await commitThread(s, null, t, who, [{ kind: "comment", body: text }]);
  return { doc: s.doc, thread: t, sidecar: result.sidecar.dir, lines: result.ids, documentChanged: false, status: ctx.thread?.status ?? "open" };
}

async function setStatus(env: ReviewEnv, target: DocumentTarget, actor: Actor, token: string, to: "open" | "resolved"): Promise<WriteResult> {
  const who = checkActor(actor);
  const t = checkToken(token);
  const s = open(env, target);
  const ctx = await loadThread(s, t);
  const from = ctx.thread?.status ?? "open";
  if (from === to) {
    return { doc: s.doc, thread: t, sidecar: ctx.state.sidecar?.dir ?? null, lines: [], documentChanged: false, status: to };
  }
  const result = await commitThread(s, null, t, who, [{ kind: to === "resolved" ? "resolve" : "reopen" }]);
  return { doc: s.doc, thread: t, sidecar: result.sidecar.dir, lines: result.ids, documentChanged: false, status: to };
}

/** Resolve a thread: append a `resolve` line. Markers stay. A resolved thread is left alone (`lines` empty). */
export function resolve(env: ReviewEnv, target: DocumentTarget, actor: Actor, token: string): Promise<WriteResult> {
  return setStatus(env, target, actor, token, "resolved");
}

/** Reopen a thread: append a `reopen` line. An open thread is left alone (`lines` empty). */
export function reopen(env: ReviewEnv, target: DocumentTarget, actor: Actor, token: string): Promise<WriteResult> {
  return setStatus(env, target, actor, token, "open");
}

/**
 * Suggest replacing the text in `range` with `replacement`: a replacement, a
 * deletion when `replacement` is empty, an insertion when `range` is empty.
 * Markers go where spec 5 allows. Appends an `anchor` line, whose `quote` is
 * the old text (the new text of an insertion), then a `comment` line when
 * `body` is given. Refuses `unsupported_document` before anything is read,
 * `invalid_replacement`, `ambiguous_sidecar`, `stale_document`, and the
 * refusals of `placement.addSuggestion`.
 */
export async function addSuggestion(
  env: ReviewEnv,
  target: DocumentTarget,
  actor: Actor,
  range: Range,
  replacement: string,
  body?: string | null,
): Promise<WriteResult> {
  refuseUnsupportedDocument(target.path);
  if (typeof replacement !== "string") throw new AquaMarkError("invalid_replacement", "the replacement is not text");
  const who = checkActor(actor);
  const text = checkBody(body, false);
  const s = open(env, target);
  const original = s.current;
  const state = await loadSidecar(s);
  const token = mintThreadToken(original, state.folded.threads.map((t) => t.token), env.random);
  const placed = placeSuggestion(original, range, replacement, token);
  const shaped = shape(placed.text, token);
  if (!shaped) throw new AquaMarkError("placement_failed", "the suggestion could not be placed");
  const quote = shaped.kind === "insert" ? shaped.inserted : shaped.deleted;
  const lines: LineFields[] = [anchorFields(original, range.start, quote, shaped.kind)];
  if (text !== null) lines.push({ kind: "comment", body: text });
  const op: EditOp = { kind: "suggest", range: { start: range.start, end: range.end }, replacement, token };
  const result = await commitThread(s, placed.text, token, who, lines, op);
  return { doc: s.doc, thread: token, sidecar: result.sidecar.dir, lines: result.ids, documentChanged: true, status: "open", shape: shaped.kind };
}

async function decide(env: ReviewEnv, target: DocumentTarget, actor: Actor, token: string, kind: "accept" | "reject"): Promise<WriteResult> {
  const who = checkActor(actor);
  const t = checkToken(token);
  const s = open(env, target);
  const ctx = await loadThread(s, t);
  if (ctx.thread?.decision) throw new AquaMarkError("already_decided", "this suggestion was already decided");
  const shaped = shape(s.current, t);
  if (!shaped) {
    if (ctx.scanned.tokens.includes(t)) throw new AquaMarkError("not_a_suggestion", "this thread is not a suggestion");
    throw new AquaMarkError("detached", "this suggestion's markers are no longer in the document");
  }
  const next = kind === "accept" ? acceptMarkers(s.current, t) : rejectMarkers(s.current, t);
  if (next === null) throw new AquaMarkError("not_a_suggestion", "this thread is not a suggestion");
  const lines: LineFields[] = [{ kind, shape: shaped.kind }];
  if ((ctx.thread?.status ?? "open") === "open") lines.push({ kind: "resolve" });
  const result = await commitThread(s, next, t, who, lines, { kind, token: t });
  return { doc: s.doc, thread: t, sidecar: result.sidecar.dir, lines: result.ids, documentChanged: true, status: "resolved", shape: shaped.kind };
}

/**
 * Accept a suggestion: apply it (spec 4.4), then append an `accept` line and,
 * if the thread was open, a `resolve` line: a decided suggestion is settled.
 * Refuses `already_decided`, `not_a_suggestion`, `detached` and `stale_document`.
 */
export function accept(env: ReviewEnv, target: DocumentTarget, actor: Actor, token: string): Promise<WriteResult> {
  return decide(env, target, actor, token, "accept");
}

/** Reject a suggestion: the reverse of `accept`, recording a `reject` line. */
export function reject(env: ReviewEnv, target: DocumentTarget, actor: Actor, token: string): Promise<WriteResult> {
  return decide(env, target, actor, token, "reject");
}

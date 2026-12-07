// SPDX-License-Identifier: MIT
/**
 * Comments and suggestions: list, add, reply, resolve, reopen, suggest,
 * accept and reject, end to end through the document and its sidecar.
 */
import {
  AquaMarkError,
  markers,
  placement,
  threads,
  type Actor,
  type FoldResult,
  type FoldedThread,
  type MarkerScan,
  type SidecarRef,
  type SuggestionKind,
  type ThreadShape,
} from "@aquamark/core";
import { clip, findQuote, headingAt } from "./text.js";
import {
  UsageError,
  appendLines,
  lookupSidecar,
  mintThreadToken,
  nowOf,
  readDocument,
  refuseUnsupportedDocument,
  rollbackDocument,
  toActor,
  treePath,
  writeDocument,
  type ActorInput,
  type LineFields,
  type Workspace,
} from "./workspace.js";

// ---------------------------------------------------------------------------
// Shapes returned to callers
// ---------------------------------------------------------------------------

/** One comment of a thread, after edits and deletes. */
export interface CommentSummary {
  id: string;
  actor: Actor;
  ts: string;
  body: string;
  /** Time of the last edit, or null. */
  editedTs: string | null;
  /** The comment's holder now (spec 8.4): the claim that holds it and that claim's actor. Null when no claim is live. */
  holder: { claim: string; actor: Actor } | null;
  /** When the holder's claim ends, or null when there is no holder. */
  until: string | null;
}

/** A claim line (spec 8.4) and whether it is live now. */
export interface ClaimSummary {
  id: string;
  /** The id of the claimed comment. */
  of: string;
  actor: Actor;
  ts: string;
  ttl_s: number;
  /** True while the claim is live: from its `ts` until it expires, is released, or its actor comments in the thread. */
  active: boolean;
}

/**
 * One thread as `listComments` reports it. This shape is stable: fields may
 * be added, never renamed or removed, within 0.x minor versions of the CLI.
 */
export interface ThreadSummary {
  /** The thread's token. */
  thread: string;
  /** `resolved` when the last `resolve` or `reopen` line is `resolve`. */
  status: "open" | "resolved";
  /** `anchored` when the token has a marker pair in the document, else `detached`. */
  state: "anchored" | "detached";
  /**
   * The shape of the markers in the document when anchored; otherwise the
   * shape the `anchor` line recorded, or null when there is none.
   */
  shape: ThreadShape | null;
  /** For an anchored comment, the text between its markers, markers removed. Otherwise null. */
  text: string | null;
  /** For an anchored suggestion, what it proposes, markers removed. Otherwise null. */
  suggestion: { kind: SuggestionKind; deleted: string; inserted: string } | null;
  /** The thread's `anchor` line: what it was attached to when created. */
  anchor: { quote: string; heading: string; shape: ThreadShape; ts: string; actor: Actor } | null;
  /** The last `detached` line, if any. */
  detached: { quote: string; heading: string; ts: string } | null;
  /** The first `accept` or `reject` line, or null while undecided. */
  decision: { kind: "accept" | "reject"; shape: SuggestionKind; ts: string; actor: Actor } | null;
  comments: CommentSummary[];
  claims: ClaimSummary[];
}

/** The result of `listComments`. */
export interface ListResult {
  /** The document, relative to the root. */
  doc: string;
  /** The sidecar folder, relative to the root, or null when the document has none. */
  sidecar: string | null;
  /** Threads in order of their first line; threads known only from markers follow, in document order. */
  threads: ThreadSummary[];
  /** Lines of `comments.jsonl` skipped as malformed (spec 7.4). */
  skipped: number;
}

/** The result of every write on a thread. */
export interface WriteResult {
  /** The document, relative to the root. */
  doc: string;
  /** The thread's token. */
  thread: string;
  /** The sidecar folder, relative to the root; null only when nothing was written and there is none. */
  sidecar: string | null;
  /** Ids of the lines appended, in order. Empty when nothing needed to change. */
  lines: string[];
  /** True when the document's text was changed. */
  documentChanged: boolean;
  /** The thread's status after the write. */
  status: "open" | "resolved";
  /** For a new suggestion, or a decided one, its shape. */
  shape?: ThreadShape;
}

// ---------------------------------------------------------------------------
// Options
// ---------------------------------------------------------------------------

export interface ListCommentsOptions {
  /** The document, relative to the root. */
  doc: string;
  /** Include resolved threads. Default: open threads only. */
  all?: boolean;
}

export interface AddCommentOptions {
  doc: string;
  /** Raw document text to anchor the comment on. */
  quote: string;
  /** Which appearance of `quote`, from 1. Default 1. */
  occurrence?: number;
  body: string;
  actor: ActorInput;
}

export interface ThreadOptions {
  doc: string;
  /** The thread's token. */
  thread: string;
  actor: ActorInput;
}

export interface ReplyOptions extends ThreadOptions {
  body: string;
}

export interface ClaimOptions {
  doc: string;
  /** The id of the comment to claim. */
  comment: string;
  /** Seconds the claim lasts, a whole number from 1 to 86400. Default 1800. */
  ttl?: number;
  /** Who claims. A claim is an agent's: `via` is required. */
  actor: ActorInput;
}

export interface ReleaseOptions {
  doc: string;
  /** The id of the claim line to end. */
  claim: string;
  /** Must be the claim's own actor, by name and `via`. */
  actor: ActorInput;
}

/** The result of `claimComment`: what was written, and who holds the comment after reading the file back. */
export interface ClaimResult extends WriteResult {
  /** The claimed comment's id. */
  comment: string;
  /** The id of the claim line appended. */
  claim: string;
  ttl_s: number;
  /** True when this actor holds the comment after the read-back: answer it. False: leave it alone. */
  holder: boolean;
  /** The comment's holder after the read-back, or null when no claim is live. */
  heldBy: { claim: string; actor: Actor; until: string } | null;
}

/** The result of `releaseClaim`. */
export interface ReleaseResult extends WriteResult {
  /** The id of the claim. */
  claim: string;
  /** True when a release line was appended; false when the claim had already ended and nothing was written. */
  released: boolean;
}

/**
 * A suggestion, in one of three forms:
 *
 * - replacement: `quote` and `with`;
 * - deletion: `quote` and `delete: true`;
 * - insertion: `after` or `before`, and `insert`.
 */
export interface AddSuggestionOptions {
  doc: string;
  quote?: string;
  with?: string;
  delete?: boolean;
  after?: string;
  before?: string;
  insert?: string;
  /** Which appearance of the quote (or of `after`/`before`), from 1. Default 1. */
  occurrence?: number;
  /** An optional first comment explaining the suggestion. */
  body?: string;
  actor: ActorInput;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function checkBody(body: unknown, required: boolean): string | null {
  if (body === undefined || body === null) {
    if (required) throw new UsageError("usage", "a body is required (--body)");
    return null;
  }
  if (typeof body !== "string" || body.trim() === "") throw new UsageError("usage", "the body is empty");
  if (threads.codePointLength(body) > threads.LIMITS.body) {
    throw new AquaMarkError("body_too_long", `the body is over ${threads.LIMITS.body} characters`);
  }
  return body;
}

function checkToken(token: unknown): string {
  if (typeof token !== "string" || !markers.isToken(token)) throw new UsageError("invalid_token", "not a well-formed thread token");
  return token;
}

async function foldSidecar(ws: Workspace, sidecar: SidecarRef | null): Promise<FoldResult> {
  return sidecar ? threads.readThreads(ws.store, sidecar) : threads.fold("");
}

/** The shape of a token's markers in `doc`, or null when it has none. */
function currentShape(doc: string, scanned: MarkerScan, token: string): ThreadShape | null {
  const s = markers.shape(doc, token);
  if (s) return s.kind;
  const c = scanned.segments.find((seg) => seg.token === token && seg.kind === "c");
  if (c) return c.inner === "" ? "point" : "comment";
  return null;
}

function summarize(doc: string, scanned: MarkerScan, token: string, t: FoldedThread | undefined, now: Date): ThreadSummary {
  const anchored = scanned.tokens.includes(token);
  const shape = anchored ? currentShape(doc, scanned, token) : (t?.anchor?.shape ?? null);
  const s = anchored ? markers.shape(doc, token) : null;
  const c = anchored ? scanned.segments.find((seg) => seg.token === token && seg.kind === "c") : undefined;
  return {
    thread: token,
    status: t?.status ?? "open",
    state: anchored ? "anchored" : "detached",
    shape,
    text: c ? markers.strip(c.inner) : null,
    suggestion: s ? { kind: s.kind, deleted: markers.strip(s.deleted), inserted: markers.strip(s.inserted) } : null,
    anchor: t?.anchor
      ? { quote: t.anchor.quote, heading: t.anchor.heading, shape: t.anchor.shape, ts: t.anchor.ts, actor: t.anchor.actor }
      : null,
    detached: t?.detached ? { quote: t.detached.quote, heading: t.detached.heading, ts: t.detached.ts } : null,
    decision: t?.decision ? { kind: t.decision.kind, shape: t.decision.shape, ts: t.decision.ts, actor: t.decision.actor } : null,
    comments: (t?.comments ?? []).map((m) => {
      const held = threads.claimHolder(t as FoldedThread, m.id, now);
      return {
        id: m.id,
        actor: m.actor,
        ts: m.ts,
        body: m.body,
        editedTs: m.editedTs,
        holder: held && { claim: held.claim.id, actor: held.claim.actor },
        until: held?.until ?? null,
      };
    }),
    claims: (t?.claims ?? []).map((cl) => ({
      id: cl.id,
      of: cl.of,
      actor: cl.actor,
      ts: cl.ts,
      ttl_s: cl.ttl_s,
      active: threads.isClaimLive(t as FoldedThread, cl, now),
    })),
  };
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

/**
 * Write the planned document, then the thread's lines. When the lines cannot
 * be written, the document is put back if nobody changed it since.
 */
async function commitThread(
  ws: Workspace,
  doc: string,
  original: string,
  next: string | null,
  token: string,
  actor: Actor,
  lines: LineFields[],
): Promise<{ sidecar: SidecarRef; ids: string[] }> {
  if (next !== null) await writeDocument(ws, doc, original, next);
  try {
    const sidecar = await threads.ensureSidecar(ws.store, doc);
    const ids = await appendLines(ws, sidecar, token, actor, lines);
    return { sidecar, ids };
  } catch (err) {
    if (next !== null) await rollbackDocument(ws, doc, next, original);
    throw err;
  }
}

interface ThreadContext {
  doc: string;
  text: string;
  sidecar: SidecarRef | null;
  folded: FoldResult;
  scanned: MarkerScan;
  thread: FoldedThread | undefined;
}

/** Read a document, its sidecar and one thread; refuse when the thread is unknown. */
async function loadThread(ws: Workspace, docPath: string, token: string): Promise<ThreadContext> {
  const doc = treePath(docPath);
  const text = await readDocument(ws, doc);
  const sidecar = await lookupSidecar(ws, doc);
  const folded = await foldSidecar(ws, sidecar);
  const scanned = markers.scan(text);
  const thread = folded.threads.find((t) => t.token === token);
  if (!thread && !scanned.tokens.includes(token)) {
    throw new AquaMarkError("thread_not_found", `no thread with this token in ${doc}`);
  }
  return { doc, text, sidecar, folded, scanned, thread };
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

/**
 * The threads of a document: by default the open ones, with `all` every one.
 * A token with markers in the document but no lines in the sidecar is a
 * thread too (open, with no comments). Throws `ambiguous_sidecar` and
 * `file_too_large` (spec 6.3, 7.5).
 */
export async function listComments(ws: Workspace, options: ListCommentsOptions): Promise<ListResult> {
  const doc = treePath(options.doc);
  const text = await readDocument(ws, doc);
  const sidecar = await lookupSidecar(ws, doc);
  const folded = await foldSidecar(ws, sidecar);
  const scanned = markers.scan(text);
  const byToken = new Map(folded.threads.map((t) => [t.token, t]));
  const tokens = [...folded.threads.map((t) => t.token), ...scanned.tokens.filter((t) => !byToken.has(t))];
  const now = nowOf(ws);
  const all = tokens.map((token) => summarize(text, scanned, token, byToken.get(token), now));
  return {
    doc,
    sidecar: sidecar?.dir ?? null,
    threads: options.all ? all : all.filter((t) => t.status === "open"),
    skipped: folded.skipped,
  };
}

/**
 * Comment on the `occurrence`-th appearance of `quote`: wrap it in comment
 * markers (spec 5 decides where exactly), then append an `anchor` line and a
 * `comment` line. The document is re-read before it is written (spec 8.5).
 * Refuses `unsupported_document` for a file whose name ends in `.mdx`
 * (spec 3), before anything is read or written.
 * Returns the new thread's token.
 */
export async function addComment(ws: Workspace, options: AddCommentOptions): Promise<WriteResult> {
  const actor = toActor(options.actor);
  const body = checkBody(options.body, true) as string;
  const doc = treePath(options.doc);
  refuseUnsupportedDocument(doc);
  const text = await readDocument(ws, doc);
  const range = findQuote(text, options.quote, options.occurrence ?? 1);
  const sidecar = await lookupSidecar(ws, doc);
  const folded = await foldSidecar(ws, sidecar);
  const token = mintThreadToken(ws, text, folded.threads.map((t) => t.token));
  const placed = placement.addComment(text, range, token);
  const shape: ThreadShape = placed.range.start === placed.range.end ? "point" : "comment";
  const quote = placed.text.slice(placed.range.start, placed.range.end);
  const result = await commitThread(ws, doc, text, placed.text, token, actor, [
    anchorFields(text, range.start, quote, shape),
    { kind: "comment", body },
  ]);
  return { doc, thread: token, sidecar: result.sidecar.dir, lines: result.ids, documentChanged: true, status: "open", shape };
}

/**
 * Reply to a thread: append a `comment` line. When `via` is given (an agent
 * writes), the reply is refused with `claimed` while another actor holds one
 * of the thread's comments (spec 8.4): it goes through only when this actor
 * is the holder or no claim is live. A reply without `via` (a person) is
 * never held back. A reply ends the replier's own claims in the thread.
 */
export async function replyComment(ws: Workspace, options: ReplyOptions): Promise<WriteResult> {
  const actor = toActor(options.actor);
  const body = checkBody(options.body, true) as string;
  const token = checkToken(options.thread);
  const ctx = await loadThread(ws, options.doc, token);
  if (actor.via !== undefined && ctx.thread) {
    const now = nowOf(ws);
    const t = ctx.thread;
    if (t.comments.some((c) => !threads.mayAnswer(t, c.id, actor, now))) {
      throw new AquaMarkError("claimed", "another actor holds a live claim on this thread");
    }
  }
  const result = await commitThread(ws, ctx.doc, ctx.text, null, token, actor, [{ kind: "comment", body }]);
  return {
    doc: ctx.doc,
    thread: token,
    sidecar: result.sidecar.dir,
    lines: result.ids,
    documentChanged: false,
    status: ctx.thread?.status ?? "open",
  };
}

/** An agent's actor for a claim or a release: `via` is required. */
function agentActor(input: ActorInput): Actor {
  const actor = toActor(input);
  if (actor.via === undefined) throw new UsageError("via_required", "a claim is an agent's: give --via");
  return actor;
}

/** Read a document's sidecar and fold it; the document must exist. */
async function loadSidecarThreads(ws: Workspace, docPath: string): Promise<{ doc: string; sidecar: SidecarRef | null; folded: FoldResult }> {
  const doc = treePath(docPath);
  await readDocument(ws, doc);
  const sidecar = await lookupSidecar(ws, doc);
  return { doc, sidecar, folded: await foldSidecar(ws, sidecar) };
}

/**
 * Claim a comment for an agent to answer (spec 8.4, experimental): append a
 * `claim` line, read the file back, and report whether this actor now holds
 * the comment. An agent answers only when `holder` is true. Needs `via`
 * (`via_required`, a usage error). Refuses `comment_not_found` when no
 * comment of the document's threads has the id. The ttl is a whole number of
 * seconds from 1 to 86400, 1800 when not given.
 */
export async function claimComment(ws: Workspace, options: ClaimOptions): Promise<ClaimResult> {
  const actor = agentActor(options.actor);
  const ttl = options.ttl ?? threads.CLAIM_TTL.default;
  if (!Number.isInteger(ttl) || ttl < threads.CLAIM_TTL.min || ttl > threads.CLAIM_TTL.max) {
    throw new UsageError("usage", `the ttl is a whole number of seconds from ${threads.CLAIM_TTL.min} to ${threads.CLAIM_TTL.max}`);
  }
  if (typeof options.comment !== "string" || options.comment === "") throw new UsageError("usage", "a comment id is required (--comment)");
  const { doc, sidecar, folded } = await loadSidecarThreads(ws, options.doc);
  const thread = folded.threads.find((t) => t.comments.some((c) => c.id === options.comment));
  if (!sidecar || !thread) throw new AquaMarkError("comment_not_found", `no comment with this id in the threads of ${doc}`);
  const ids = await appendLines(ws, sidecar, thread.token, actor, [{ kind: "claim", of: options.comment, ttl_s: ttl }]);
  const claim = ids[0] as string;
  // Read back: the holder is decided by every claim in the file now, ours included.
  const after = (await threads.readThreads(ws.store, sidecar)).threads.find((t) => t.token === thread.token);
  const held = after ? threads.claimHolder(after, options.comment, nowOf(ws)) : null;
  return {
    doc,
    thread: thread.token,
    sidecar: sidecar.dir,
    lines: ids,
    documentChanged: false,
    status: after?.status ?? thread.status,
    comment: options.comment,
    claim,
    ttl_s: ttl,
    holder: held !== null && held.claim.id === claim,
    heldBy: held && { claim: held.claim.id, actor: held.claim.actor, until: held.until },
  };
}

/**
 * End a claim before it expires (spec 8.4, experimental): append a `release`
 * line naming it. Only the claim's own actor, by name and `via`, may release
 * it: anyone else is refused with `not_claimant`. A claim that has already
 * ended (expired, released, or spent by its actor's reply) is left alone:
 * nothing is written and `released` is false. Needs `via` (`via_required`).
 * Refuses `claim_not_found` when no claim line of the document has the id.
 */
export async function releaseClaim(ws: Workspace, options: ReleaseOptions): Promise<ReleaseResult> {
  const actor = agentActor(options.actor);
  if (typeof options.claim !== "string" || options.claim === "") throw new UsageError("usage", "a claim id is required (--claim)");
  const { doc, sidecar, folded } = await loadSidecarThreads(ws, options.doc);
  const thread = folded.threads.find((t) => t.claims.some((c) => c.id === options.claim));
  const claim = thread?.claims.find((c) => c.id === options.claim);
  if (!sidecar || !thread || !claim) throw new AquaMarkError("claim_not_found", `no claim with this id in the threads of ${doc}`);
  if (claim.actor.name !== actor.name || (claim.actor.via ?? null) !== (actor.via ?? null)) {
    throw new AquaMarkError("not_claimant", "only the actor that made a claim may release it");
  }
  const now = nowOf(ws);
  const start = threads.parseTimestamp(claim.ts);
  const upcoming = start !== null && start.seconds * 1000 + Number(`0.${start.fraction || "0"}`) * 1000 > now.getTime();
  const ended = threads.claimEnd(thread, claim) === null || (!upcoming && !threads.isClaimLive(thread, claim, now));
  const base = { doc, thread: thread.token, documentChanged: false, status: thread.status, claim: claim.id };
  if (ended) return { ...base, sidecar: sidecar.dir, lines: [], released: false };
  const ids = await appendLines(ws, sidecar, thread.token, actor, [{ kind: "release", of: claim.id }]);
  return { ...base, sidecar: sidecar.dir, lines: ids, released: true };
}

async function setStatus(ws: Workspace, options: ThreadOptions, to: "open" | "resolved"): Promise<WriteResult> {
  const actor = toActor(options.actor);
  const token = checkToken(options.thread);
  const ctx = await loadThread(ws, options.doc, token);
  const from = ctx.thread?.status ?? "open";
  if (from === to) {
    return { doc: ctx.doc, thread: token, sidecar: ctx.sidecar?.dir ?? null, lines: [], documentChanged: false, status: to };
  }
  const kind = to === "resolved" ? "resolve" : "reopen";
  const result = await commitThread(ws, ctx.doc, ctx.text, null, token, actor, [{ kind }]);
  return { doc: ctx.doc, thread: token, sidecar: result.sidecar.dir, lines: result.ids, documentChanged: false, status: to };
}

/**
 * Resolve a thread: append a `resolve` line. Markers stay in the document.
 * A thread that is already resolved is left alone (no line, `lines` empty).
 */
export function resolveThread(ws: Workspace, options: ThreadOptions): Promise<WriteResult> {
  return setStatus(ws, options, "resolved");
}

/** Reopen a thread: append a `reopen` line. A thread that is already open is left alone. */
export function reopenThread(ws: Workspace, options: ThreadOptions): Promise<WriteResult> {
  return setStatus(ws, options, "open");
}

/**
 * Suggest a change: a replacement, a deletion or an insertion (see
 * `AddSuggestionOptions`). Markers go where spec 5 allows; a suggestion that
 * would cut a token takes the whole token. Appends an `anchor` line, then a
 * `comment` line when `body` is given. Returns the new thread's token.
 *
 * The `anchor` line's `quote` is the text between the new markers: the old
 * text of a replacement or deletion, the new text of an insertion. Refuses
 * `unsupported_document` for a file whose name ends in `.mdx` (spec 3).
 */
export async function addSuggestion(ws: Workspace, options: AddSuggestionOptions): Promise<WriteResult> {
  const actor = toActor(options.actor);
  const body = checkBody(options.body, false);
  const doc = treePath(options.doc);
  refuseUnsupportedDocument(doc);
  const occurrence = options.occurrence ?? 1;
  const hasQuote = options.quote !== undefined;
  const hasWith = options.with !== undefined;
  const hasDelete = options.delete === true;
  const hasAfter = options.after !== undefined;
  const hasBefore = options.before !== undefined;
  const hasInsert = options.insert !== undefined;
  const modes = [hasQuote && hasWith && !hasDelete, hasQuote && hasDelete && !hasWith, (hasAfter !== hasBefore) && hasInsert];
  if (modes.filter(Boolean).length !== 1 || (hasQuote && (hasAfter || hasBefore || hasInsert))) {
    throw new UsageError(
      "usage",
      "give --quote with --with or --delete, or --after or --before with --insert",
    );
  }
  if (hasWith && options.with === "") throw new UsageError("usage", "--with is empty; use --delete to suggest a deletion");
  if (hasInsert && options.insert === "") throw new UsageError("usage", "--insert is empty");

  const text = await readDocument(ws, doc);
  let range;
  let replacement: string;
  if (hasQuote) {
    range = findQuote(text, options.quote as string, occurrence);
    replacement = hasDelete ? "" : (options.with as string);
  } else {
    const found = findQuote(text, (hasAfter ? options.after : options.before) as string, occurrence);
    const at = hasAfter ? found.end : found.start;
    range = { start: at, end: at };
    replacement = options.insert as string;
  }
  const sidecar = await lookupSidecar(ws, doc);
  const folded = await foldSidecar(ws, sidecar);
  const token = mintThreadToken(ws, text, folded.threads.map((t) => t.token));
  const placed = placement.addSuggestion(text, range, replacement, token);
  const shaped = markers.shape(placed.text, token);
  if (!shaped) throw new AquaMarkError("placement_failed", "the suggestion could not be placed");
  const quote = shaped.kind === "insert" ? shaped.inserted : shaped.deleted;
  const lines: LineFields[] = [anchorFields(text, range.start, quote, shaped.kind)];
  if (body !== null) lines.push({ kind: "comment", body });
  const result = await commitThread(ws, doc, text, placed.text, token, actor, lines);
  return {
    doc,
    thread: token,
    sidecar: result.sidecar.dir,
    lines: result.ids,
    documentChanged: true,
    status: "open",
    shape: shaped.kind,
  };
}

async function decide(ws: Workspace, options: ThreadOptions, kind: "accept" | "reject"): Promise<WriteResult> {
  const actor = toActor(options.actor);
  const token = checkToken(options.thread);
  const ctx = await loadThread(ws, options.doc, token);
  if (ctx.thread?.decision) throw new AquaMarkError("already_decided", "this suggestion was already decided");
  const shaped = markers.shape(ctx.text, token);
  if (!shaped) {
    if (ctx.scanned.tokens.includes(token)) throw new AquaMarkError("not_a_suggestion", "this thread is not a suggestion");
    throw new AquaMarkError("detached", "this suggestion's markers are no longer in the document");
  }
  const next = kind === "accept" ? markers.accept(ctx.text, token) : markers.reject(ctx.text, token);
  if (next === null) throw new AquaMarkError("not_a_suggestion", "this thread is not a suggestion");
  const lines: LineFields[] = [{ kind, shape: shaped.kind }];
  if ((ctx.thread?.status ?? "open") === "open") lines.push({ kind: "resolve" });
  const result = await commitThread(ws, ctx.doc, ctx.text, next, token, actor, lines);
  return {
    doc: ctx.doc,
    thread: token,
    sidecar: result.sidecar.dir,
    lines: result.ids,
    documentChanged: true,
    status: "resolved",
    shape: shaped.kind,
  };
}

/**
 * Accept a suggestion: apply it to the document (spec 4.4), then append an
 * `accept` line and, if the thread was open, a `resolve` line. A decided
 * suggestion is settled, so its thread is resolved; reopen it to go on
 * talking. Refuses `already_decided`, `not_a_suggestion`, `detached`, and
 * `stale_document` when the document changed since it was read.
 */
export function acceptSuggestion(ws: Workspace, options: ThreadOptions): Promise<WriteResult> {
  return decide(ws, options, "accept");
}

/** Reject a suggestion: the reverse of `acceptSuggestion`, recording a `reject` line. */
export function rejectSuggestion(ws: Workspace, options: ThreadOptions): Promise<WriteResult> {
  return decide(ws, options, "reject");
}

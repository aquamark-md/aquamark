// SPDX-License-Identifier: MIT
/**
 * The open document's threads, and the review actions on them, through
 * core's own functions over the storage interface. Nothing here knows which
 * backend is behind the storage.
 *
 * Every action works on the document as last loaded or saved, and writes it
 * only if the file still holds exactly that (spec 8.5): the document writer
 * below goes through the open document's version check.
 */
import {
  AquaMarkError,
  markers,
  review,
  threads,
  type Actor,
  type ClaimLine,
  type FileStore,
  type FoldedComment,
  type FoldedThread,
  type Range,
  type SidecarRef,
  type SuggestionShape,
  type ThreadDecision,
  type ThreadShape,
} from "@aquamark/core";
import type { OpenDocument } from "./session.js";

/** One claim on a comment that is live now (spec 8.4): who holds it, and until when. */
export interface LiveClaim {
  commentId: string;
  actor: Actor;
  until: string;
}

/** A thread as the panel shows it. */
export interface ThreadView {
  token: string;
  /** The folded thread, or null when the document has markers but the sidecar has no line for them. */
  thread: FoldedThread | null;
  /** True when the thread's markers are in the document. */
  present: boolean;
  /** Where its markers are, in file offsets, when present: the span of all its segments. */
  range: Range | null;
  /** The shape the markers take now, or the anchor's when they are gone. */
  shape: ThreadShape | null;
  /** For a suggestion still in the document, what it proposes. */
  suggestion: SuggestionShape | null;
  quote: string;
  heading: string;
  status: "open" | "resolved";
  decision: ThreadDecision | null;
  comments: FoldedComment[];
  claims: LiveClaim[];
}

export interface ThreadsState {
  sidecar: SidecarRef | null;
  /** True when more than one sidecar qualifies (spec 6.3): a person must choose, and the app writes nothing. */
  ambiguous: boolean;
  threads: ThreadView[];
  /** Malformed lines a reader skips (spec 7.4). */
  skipped: number;
  /** Lines of kinds this app does not know. They are kept untouched. */
  unknown: number;
  /** Conflict copies beside `comments.jsonl` (spec 8.3). */
  copies: string[];
  /** Lines the copies hold that `comments.jsonl` does not: what merging would add. */
  missing: number;
}

/** The threads of `path`, whose text is `text`, without writing anything. */
export async function loadThreads(store: FileStore, path: string, text: string, now: Date = new Date()): Promise<ThreadsState> {
  const found = await threads.findSidecar(store, path);
  const state: ThreadsState = { sidecar: null, ambiguous: false, threads: [], skipped: 0, unknown: 0, copies: [], missing: 0 };
  if (found.status === "ambiguous_sidecar") state.ambiguous = true;
  let folded: FoldedThread[] = [];
  if (found.status === "found") {
    state.sidecar = found.sidecar;
    const merged = await threads.readMergedThreads(store, found.sidecar);
    folded = merged.folded.threads;
    state.skipped = merged.folded.skipped;
    state.unknown = merged.folded.unknown;
    state.copies = merged.copies;
    if (merged.copies.length > 0) state.missing = await missingLines(store, found.sidecar, merged.copies);
  }
  state.threads = threadViews(text, folded, now);
  return state;
}

/** How many lines with an id the copies hold that `comments.jsonl` does not. */
async function missingLines(store: FileStore, sidecar: SidecarRef, copies: string[]): Promise<number> {
  const ids = (text: string): Set<string> => {
    const out = new Set<string>();
    for (const p of threads.parseLines(text)) if (p.ok && typeof p.line.id === "string") out.add(p.line.id);
    return out;
  };
  const have = ids((await store.readText(sidecar.commentsPath)) ?? "");
  const extra = new Set<string>();
  for (const copy of copies) {
    const size = await store.size(copy);
    if (size === null || size > threads.LIMITS.fileBytes) continue;
    for (const id of ids((await store.readText(copy)) ?? "")) if (!have.has(id)) extra.add(id);
  }
  return extra.size;
}

/** Threads in document order, then those whose markers are gone. */
export function threadViews(text: string, folded: FoldedThread[], now: Date): ThreadView[] {
  const scanned = markers.scan(text);
  const byToken = new Map(folded.map((t) => [t.token, t]));
  const spans = new Map<string, Range>();
  for (const s of scanned.segments) {
    const r = spans.get(s.token);
    spans.set(s.token, r ? { start: Math.min(r.start, s.start), end: Math.max(r.end, s.end) } : { start: s.start, end: s.end });
  }
  const view = (token: string): ThreadView => {
    const t = byToken.get(token) ?? null;
    const range = spans.get(token) ?? null;
    const suggestion = range ? markers.shape(text, token) : null;
    const anchorShape = t?.anchor?.shape ?? null;
    const shape: ThreadShape | null = suggestion ? suggestion.kind : range ? (anchorShape === "point" ? "point" : "comment") : anchorShape;
    const claims: LiveClaim[] = [];
    if (t) {
      for (const c of t.comments) {
        const holder = threads.claimHolder(t, c.id, now);
        if (holder) claims.push({ commentId: c.id, actor: (holder.claim as ClaimLine).actor, until: holder.until });
      }
    }
    return {
      token,
      thread: t,
      present: range !== null,
      range,
      shape,
      suggestion,
      quote: t?.anchor?.quote ?? t?.detached?.quote ?? (range ? markers.strip(text.slice(range.start, range.end)) : ""),
      heading: t?.anchor?.heading ?? t?.detached?.heading ?? "",
      status: t?.status ?? "open",
      decision: t?.decision ?? null,
      comments: t?.comments ?? [],
      claims,
    };
  };
  const out = scanned.tokens.map(view);
  for (const t of folded) if (!spans.has(t.token)) out.push(view(t.token));
  return out;
}

/** The status the editor draws a thread with. */
export function drawnStatus(v: ThreadView): "open" | "resolved" | "accepted" | "rejected" {
  if (v.decision) return v.decision.kind === "accept" ? "accepted" : "rejected";
  return v.status;
}

/**
 * A `DocumentWriter` through the open document: it writes only when the
 * file still holds the version loaded, and refuses with `stale_document`
 * otherwise. A rollback writes the old text back only if the file still
 * holds what the action wrote.
 */
export function documentWriter(doc: OpenDocument): review.DocumentWriter {
  return {
    async apply(edit) {
      if (doc.text !== edit.before) throw new AquaMarkError("stale_document", `${edit.path} changed after the edit was planned; nothing was written`);
      const outcome = await doc.save(edit.after);
      if (!outcome.ok) throw new AquaMarkError("stale_document", `${edit.path} changed on disk; nothing was written`);
    },
    async rollback(edit) {
      try {
        if (doc.text === edit.after) await doc.save(edit.before);
      } catch {
        // The original failure is what the caller reports.
      }
    },
  };
}

/** What an action needs: the store, the open document, and the person. */
export interface ActionContext {
  store: FileStore;
  doc: OpenDocument;
  actor: Actor;
  now?: () => Date;
}

function env(ctx: ActionContext): review.ReviewEnv {
  // Conflict copies are merged before a write, as the command does; the app
  // offers the merge first, so a person has already agreed when this runs.
  return { store: ctx.store, writer: documentWriter(ctx.doc), now: ctx.now, conflictCopies: "merge" };
}

function target(ctx: ActionContext): review.DocumentTarget {
  return { path: ctx.doc.path, text: ctx.doc.text };
}

/** The review actions, each a single call to core. */
export const actions = {
  comment: (ctx: ActionContext, range: Range, body: string) => review.addComment(env(ctx), target(ctx), ctx.actor, range, body),
  suggest: (ctx: ActionContext, range: Range, replacement: string, body?: string | null) =>
    review.addSuggestion(env(ctx), target(ctx), ctx.actor, range, replacement, body),
  reply: (ctx: ActionContext, token: string, body: string) => review.reply(env(ctx), target(ctx), ctx.actor, token, body),
  resolve: (ctx: ActionContext, token: string) => review.resolve(env(ctx), target(ctx), ctx.actor, token),
  reopen: (ctx: ActionContext, token: string) => review.reopen(env(ctx), target(ctx), ctx.actor, token),
  accept: (ctx: ActionContext, token: string) => review.accept(env(ctx), target(ctx), ctx.actor, token),
  reject: (ctx: ActionContext, token: string) => review.reject(env(ctx), target(ctx), ctx.actor, token),
  /** Append the conflict copies' missing lines to `comments.jsonl`. Returns how many. */
  mergeCopies: (store: FileStore, sidecar: SidecarRef) => threads.mergeConflictCopies(store, sidecar),
};

/** Words for a refusal from core, without file content. */
export function refusalText(err: unknown): string {
  const code = (err as { code?: string } | null)?.code ?? "";
  switch (code) {
    case "stale_document":
      return "The document changed on disk, so nothing was written. Reload it and try again.";
    case "ambiguous_sidecar":
      return "More than one comments folder claims this document, so nothing was written. Someone must choose which one to keep.";
    case "claimed":
      return "Someone else is working on this thread.";
    case "already_decided":
      return "This suggestion was already decided.";
    case "detached":
      return "This suggestion's place in the text is gone, so it cannot be applied.";
    case "not_a_suggestion":
      return "This thread is not a suggestion.";
    case "body_required":
      return "Write something first.";
    case "body_too_long":
      return `That is over the limit of ${threads.LIMITS.body} characters.`;
    case "file_too_large":
      return "The comments file would grow past its size limit, so nothing was added.";
    case "not_confirmed":
      return "The new line could not be confirmed in the comments file. Check the file and try again.";
    case "unsupported_document":
      return "This file is not a Markdown document, so no marker can be written into it.";
    case "thread_not_found":
      return "That thread is no longer in this document or its comments file.";
    case "empty_range":
      return "Select the text first.";
    case "inside_suggestion":
      return "That text is already inside a suggestion. Decide that one first.";
    case "inside_code_block":
      return "A review mark cannot go inside a code block.";
    case "inside_front_matter":
      return "A review mark cannot go inside the document's front matter.";
    case "inside_tag":
      return "A review mark cannot go inside an HTML tag.";
    case "table_structure":
      return "A review mark cannot go there without breaking the table. Select text inside one cell.";
    case "marker_in_text":
      return "The new text holds something spelled like a review mark. Change it and try again.";
    case "out_of_bounds":
    case "placement_failed":
      return "A review mark cannot go exactly there. Try a different selection.";
    default:
      return `That did not work (${code || "error"}).`;
  }
}

// SPDX-License-Identifier: MIT
/**
 * What the side panel shows for one note, as plain data: built from the
 * folded threads of its sidecar and a scan of its markers. The view only
 * draws this.
 *
 * Names are kept exactly as written in the file. They are claims (spec 7.3),
 * so nothing here marks one as verified.
 */
import { markers, type FoldResult, type FoldedThread, type MarkerScan, type ThreadShape } from "@aquamark/core";

/** One comment of a thread, after edits and deletes. */
export interface PanelComment {
  id: string;
  /** The `actor.name` as written. */
  name: string;
  /** The agent that wrote it for that person, as written; null for a person writing. */
  via: string | null;
  /** The comment's time as written (RFC 3339, UTC). */
  ts: string;
  body: string;
  edited: boolean;
}

/** The label the panel gives a thread. */
export type PanelStatus = "open" | "resolved" | "accepted" | "rejected";

/** An action a thread offers in the panel. */
export type PanelAction = "reply" | "resolve" | "reopen" | "accept" | "reject";

export interface PanelThread {
  token: string;
  /** `accepted` or `rejected` once a suggestion is decided; otherwise `open` or `resolved`. */
  status: PanelStatus;
  /** True when the token has a marker pair in the note (spec 7.2). */
  anchored: boolean;
  /** The markers' shape when anchored; else what the `anchor` line recorded; null when unknown. */
  shape: ThreadShape | null;
  /** For an anchored comment, the text between its markers, markers removed. */
  text: string | null;
  /** For an anchored suggestion, its old and new text, markers removed. */
  suggestion: { kind: "insert" | "delete" | "replace"; deleted: string; inserted: string } | null;
  /** What the thread was attached to when it was created, from its `anchor` line, or from its `detached` line. */
  quote: string | null;
  heading: string | null;
  comments: PanelComment[];
  actions: PanelAction[];
}

export interface PanelModel {
  threads: PanelThread[];
  /** Lines of `comments.jsonl` skipped as malformed (spec 7.4). */
  skipped: number;
  /** Well-formed lines of a kind this reader does not know: kept, not shown. */
  unknown: number;
  /** Markers with no partner, which stay in the note as written. */
  orphans: number;
}

function currentShape(doc: string, scanned: MarkerScan, token: string): ThreadShape | null {
  const s = markers.shape(doc, token);
  if (s) return s.kind;
  const c = scanned.segments.find((seg) => seg.token === token && seg.kind === "c");
  if (c) return c.inner === "" ? "point" : "comment";
  return null;
}

function panelThread(doc: string, scanned: MarkerScan, token: string, t: FoldedThread | undefined): PanelThread {
  const anchored = scanned.tokens.includes(token);
  const shape = anchored ? currentShape(doc, scanned, token) : (t?.anchor?.shape ?? null);
  const s = anchored ? markers.shape(doc, token) : null;
  const c = anchored ? scanned.segments.find((seg) => seg.token === token && seg.kind === "c") : undefined;
  const resolved = (t?.status ?? "open") === "resolved";
  const decision = t?.decision?.kind ?? null;
  const status: PanelStatus = decision === "accept" ? "accepted" : decision === "reject" ? "rejected" : resolved ? "resolved" : "open";
  const isSuggestion = s !== null;
  const actions: PanelAction[] = ["reply", resolved ? "reopen" : "resolve"];
  if (isSuggestion && decision === null) actions.push("accept", "reject");
  const where = t?.anchor ?? t?.detached ?? null;
  return {
    token,
    status,
    anchored,
    shape,
    text: c ? markers.strip(c.inner) : null,
    suggestion: s ? { kind: s.kind, deleted: markers.strip(s.deleted), inserted: markers.strip(s.inserted) } : null,
    quote: where ? where.quote : null,
    heading: where ? where.heading : null,
    comments: (t?.comments ?? []).map((m) => ({
      id: m.id,
      name: m.actor.name,
      via: typeof m.actor.via === "string" ? m.actor.via : null,
      ts: m.ts,
      body: m.body,
      edited: m.editedTs !== null,
    })),
    actions,
  };
}

/**
 * The panel's model for a note: every thread of its sidecar, in order of
 * first line, then threads known only from markers, in note order.
 */
export function threadsForPanel(folded: FoldResult, doc: string): PanelModel {
  const scanned = markers.scan(doc);
  const byToken = new Map(folded.threads.map((t) => [t.token, t]));
  const tokens = [...folded.threads.map((t) => t.token), ...scanned.tokens.filter((t) => !byToken.has(t))];
  return {
    threads: tokens.map((token) => panelThread(doc, scanned, token, byToken.get(token))),
    skipped: folded.skipped,
    unknown: folded.unknown,
    orphans: scanned.orphans.length,
  };
}

/** The text the panel shows for a comment's author: the name as written, then "via <agent>" when present. */
export function authorLabel(c: Pick<PanelComment, "name" | "via">): string {
  return c.via === null ? c.name : `${c.name} via ${c.via}`;
}

/**
 * Each thread's status for the editor, from the sidecar alone: `accepted` or
 * `rejected` once a suggestion is decided, otherwise `open` or `resolved`.
 */
export function threadStatuses(folded: FoldResult): Map<string, PanelStatus> {
  const out = new Map<string, PanelStatus>();
  for (const t of folded.threads) {
    const kind = t.decision?.kind ?? null;
    out.set(t.token, kind === "accept" ? "accepted" : kind === "reject" ? "rejected" : t.status);
  }
  return out;
}

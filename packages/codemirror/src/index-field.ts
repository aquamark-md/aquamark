// SPDX-License-Identifier: MIT
/**
 * The marker index: every marker of the document, found with
 * `@aquamark/core` and kept up to date as the document changes.
 *
 * Positions are editor positions. The editor counts a line break as one
 * position whatever the line separator, and markers never hold a line break,
 * so the index scans the document joined with "\n" and its offsets are
 * positions.
 */
import { markers, type MarkerSegment } from "@aquamark/core";
import { StateField, type EditorState, type Text } from "@codemirror/state";

/** One marker as core counts it: its guard, if it has one, is part of it. */
export interface MarkerSpan {
  from: number;
  to: number;
  token: string;
  close: boolean;
  /** Index of the partner in `MarkerIndex.hits`, or -1 for an orphan. */
  partner: number;
}

export interface MarkerIndex {
  /** Every recognised marker, in document order. */
  readonly hits: readonly MarkerSpan[];
  /** Paired markers, ordered by their open marker. */
  readonly segments: readonly MarkerSegment[];
  /** The spans of paired markers, guards included, in document order. These are hidden. */
  readonly hidden: readonly MarkerSpan[];
  /** Orphan markers, guards included. These stay visible. */
  readonly orphans: readonly MarkerSpan[];
}

export function indexText(doc: Text): MarkerIndex {
  const text = doc.toString();
  const hits: MarkerSpan[] = markers.markerHits(text).map((h) => ({
    from: h.start,
    to: h.end,
    token: h.token,
    close: h.close,
    partner: h.partner,
  }));
  return {
    hits,
    segments: markers.scan(text).segments,
    hidden: hits.filter((h) => h.partner >= 0),
    orphans: hits.filter((h) => h.partner < 0),
  };
}

export const markerIndex = StateField.define<MarkerIndex>({
  create: (state) => indexText(state.doc),
  update: (value, tr) => (tr.docChanged ? indexText(tr.state.doc) : value),
});

/** The index of `state`, computed on the spot when the extension is not loaded. */
export function indexOf(state: EditorState): MarkerIndex {
  return state.field(markerIndex, false) ?? indexText(state.doc);
}

/**
 * The thread the main selection head is in: the innermost paired segment
 * whose inner text holds the head, ends included. A segment with no inner
 * text (a point comment, or an emptied pair) counts from its open marker's
 * start to its close marker's end, so a cursor beside its widget selects it.
 */
export function threadAt(index: MarkerIndex, pos: number): string | null {
  let best: MarkerSegment | null = null;
  for (const s of index.segments) {
    const empty = s.innerStart === s.innerEnd;
    const from = empty ? s.start : s.innerStart;
    const to = empty ? s.end : s.innerEnd;
    if (pos < from || pos > to) continue;
    if (!best || s.end - s.start < best.end - best.start) best = s;
  }
  return best ? best.token : null;
}

export const selectedThreadField = StateField.define<string | null>({
  create: (state) => threadAt(indexOf(state), state.selection.main.head),
  update: (value, tr) =>
    tr.docChanged || tr.selection ? threadAt(indexOf(tr.state), tr.state.selection.main.head) : value,
});

/** The token of the thread the main selection head is in, or null. */
export function selectedThread(state: EditorState): string | null {
  return state.field(selectedThreadField, false) ?? threadAt(indexOf(state), state.selection.main.head);
}

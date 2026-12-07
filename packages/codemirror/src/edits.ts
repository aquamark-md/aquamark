// SPDX-License-Identifier: MIT
/**
 * The edit rule: widen to the whole marker, and keep a marker whose partner
 * the edit does not also remove.
 *
 * Markers are hidden, so a person cannot see what an edit does to them. This
 * module makes sure no edit made by a person leaves half a marker or half a
 * pair:
 *
 * 1. A change that cuts into a paired marker, its guard included, widens to
 *    cover the whole marker. A point insertion inside one moves to its edge:
 *    the end of an open marker or the start of a close marker, so the text
 *    lands inside the thread's text.
 * 2. A paired marker the change covers is removed only when the same
 *    transaction also removes its partner. Otherwise the change is split
 *    around it, so the marker and its guard survive and only the text around
 *    them changes. Inserted text goes where the change starts, or just
 *    after the kept markers the change starts with. A pair left with nothing
 *    between is a point, which is valid.
 * 3. A change that covers a whole pair removes it. The thread is then
 *    detached; recording that is the host's job.
 * 4. Orphan markers are visible text and are edited like any other text.
 * 5. Text a person inserts never brings markers in: marker-shaped text and
 *    its guard are dropped from it (`input.*`, paste and drop included, and
 *    `move.drop`, a drag within the editor, which works like cut and paste).
 * 6. A single-character deletion that would remove only hidden markers,
 *    whether ones it must keep or a whole point comment, steps over them and
 *    deletes the next character instead, so Backspace and Delete never seem
 *    to do nothing and never remove a thread the person cannot see.
 * 7. Any other move (`move.line`, `move.character`) moves text as it is. A
 *    move that rule 1 or 2 would have to change is refused: the transaction
 *    is replaced by one that changes nothing. A move that carries whole
 *    pairs, or no marker at all, goes through.
 *
 * The rule applies only to transactions a person makes: user events
 * `input.*`, `delete.*` (cut is `delete.cut`) and `move.*`. Undo and redo,
 * this package's own commands, and transactions from the host or a remote
 * peer without a user event pass untouched, so undo restores the exact
 * bytes.
 *
 * Copy and cut drop every marker-shaped text and its guard from what goes to
 * the clipboard, and paste drops them from what comes in, so markers never
 * travel.
 */
import {
  Annotation,
  ChangeSet,
  EditorSelection,
  EditorState,
  Transaction,
  findClusterBreak,
  type ChangeSpec,
  type TransactionSpec,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { indexOf, type MarkerSpan } from "./index-field.js";

/** Marks transactions made by this package's commands, which the edit rule leaves alone. */
export const ownEdit = Annotation.define<boolean>();

/**
 * Anything spelled like a marker, with the guard before it. This is the
 * shape `@aquamark/core` recognises (spec 4.1 and 4.6). It is used only to
 * drop markers from text crossing the clipboard, where a fragment may hold
 * one marker of a pair, so pairing does not apply.
 */
const MARKER_SHAPE = /(?:&#8288;|⁠)?<!--\/?mica:(?:c|s\+|s-|s):[A-Za-z0-9_-]{6,32}-->/g;

/** `text` with every marker-shaped string and its guard removed. */
export function dropMarkers(text: string): string {
  return text.replace(MARKER_SHAPE, "");
}

interface Piece {
  from: number;
  to: number;
  insert: string;
}

function ruleApplies(tr: Transaction): boolean {
  if (!tr.docChanged || tr.annotation(ownEdit)) return false;
  return tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.isUserEvent("move");
}

/** Widen `p` so it cuts no hidden marker (rule 1). */
function widen(p: Piece, hidden: readonly MarkerSpan[]): Piece {
  let { from, to } = p;
  for (const m of hidden) {
    if (m.to <= from) continue;
    if (m.from >= to) break;
    if (from === to) {
      // A point strictly inside a marker moves to the edge on the thread's side.
      if (m.from < from && from < m.to) from = to = m.close ? m.from : m.to;
      continue;
    }
    if (m.from < from && from < m.to) from = m.from;
    if (m.from < to && to < m.to) to = m.to;
  }
  return { from, to, insert: p.insert };
}

/**
 * Merge pieces that overlap after widening, keeping their inserted text in
 * order. `owner[i]` is the merged piece that took piece `i`.
 */
function merge(pieces: Piece[]): { merged: Piece[]; owner: number[] } {
  const merged: Piece[] = [];
  const owner: number[] = [];
  for (const p of pieces) {
    const last = merged[merged.length - 1];
    if (last && p.from < last.to) {
      last.to = Math.max(last.to, p.to);
      last.insert += p.insert;
    } else {
      merged.push({ ...p });
    }
    owner.push(merged.length - 1);
  }
  return { merged, owner };
}

/**
 * Split `p` around the markers it must keep (rule 2). The inserted text goes
 * at the change's start, or, when the change starts with kept markers, just
 * after them, so text typed over a selection that starts at a thread's open
 * marker stays inside the thread. `at` is where it goes.
 */
function split(p: Piece, keep: readonly MarkerSpan[]): { pieces: Piece[]; at: number } {
  const inside = keep.filter((m) => m.from >= p.from && m.to <= p.to && m.from < m.to);
  if (inside.length === 0) return { pieces: [p], at: p.from };
  const pieces: Piece[] = [];
  let pos = p.from;
  let insert: string | null = p.insert;
  let at = -1;
  for (const m of inside) {
    if (m.from > pos) {
      pieces.push({ from: pos, to: m.from, insert: insert ?? "" });
      if (insert !== null) at = pos;
      insert = null;
    }
    pos = m.to;
  }
  if (p.to > pos || insert) pieces.push({ from: pos, to: p.to, insert: insert ?? "" });
  if (at < 0) at = pos;
  return { pieces, at };
}

/**
 * True when `pieces` insert nothing and delete no visible character: each
 * deleted range is made of hidden markers only. A view's atomic ranges let
 * Backspace or Delete take a point comment's two markers at once, so a
 * single-character deletion can cover a whole pair and nothing else.
 */
function removesOnlyHidden(pieces: Piece[], hidden: readonly MarkerSpan[]): boolean {
  return pieces.every((p) => {
    if (p.insert !== "") return false;
    let at = p.from;
    for (const m of hidden) {
      if (m.to <= at) continue;
      if (m.from > at || at >= p.to) break;
      at = m.to;
    }
    return at >= p.to;
  });
}

/** Rule 6: step over hidden markers next to `pos` and delete one character beyond them. */
function stepDelete(state: EditorState, hidden: readonly MarkerSpan[], pos: number, forward: boolean): Piece | null {
  let at = pos;
  for (let moved = true; moved; ) {
    moved = false;
    for (const m of hidden) {
      if (forward ? m.from === at && m.to > at : m.to === at && m.from < at) {
        at = forward ? m.to : m.from;
        moved = true;
      }
    }
  }
  const line = state.doc.lineAt(at);
  if (forward) {
    if (at >= state.doc.length) return null;
    const to = at === line.to ? at + 1 : line.from + findClusterBreak(line.text, at - line.from, true);
    return { from: at, to, insert: "" };
  }
  if (at <= 0) return null;
  const from = at === line.from ? at - 1 : line.from + findClusterBreak(line.text, at - line.from, false);
  return { from, to: at, insert: "" };
}

/** Apply the edit rule to one transaction. Returns the transaction itself when nothing needs to change. */
export function applyEditRule(tr: Transaction): Transaction | TransactionSpec | readonly TransactionSpec[] {
  if (!ruleApplies(tr)) return tr;
  const state = tr.startState;
  const index = indexOf(state);
  const stripInput = tr.isUserEvent("input") || tr.isUserEvent("move.drop");
  const plainMove = tr.isUserEvent("move") && !tr.isUserEvent("move.drop");

  let changed = false;
  const original: Piece[] = [];
  const landed: { from: number; to: number }[] = [];
  tr.changes.iterChanges((fromA, toA, fromB, toB, inserted) => {
    const text = inserted.sliceString(0, inserted.length, state.lineBreak);
    const insert = stripInput ? dropMarkers(text) : text;
    if (insert !== text) changed = true;
    original.push({ from: fromA, to: toA, insert });
    landed.push({ from: fromB, to: toB });
  });

  const { merged: widened, owner } = merge(original.map((p) => widen(p, index.hidden)));
  if (widened.length !== original.length || widened.some((p, i) => p.from !== original[i]?.from || p.to !== original[i]?.to)) {
    changed = true;
  }

  // A paired marker is removed only when its partner is removed by the same transaction.
  const covered = new Set<number>();
  index.hits.forEach((m, i) => {
    if (m.partner >= 0 && widened.some((p) => p.from <= m.from && m.to <= p.to)) covered.add(i);
  });
  const keep = index.hits.filter((m, i) => covered.has(i) && !covered.has(m.partner));
  if (keep.length > 0) changed = true;
  const splits = widened.map((p) => split(p, keep));
  let pieces = splits.flatMap((x) => x.pieces);
  // Where each merged piece's inserted text starts, in the old document.
  const insertAt = splits.map((x) => x.at);

  const single = tr.isUserEvent("delete.backward") || tr.isUserEvent("delete.forward");
  if (single && original.length === 1 && removesOnlyHidden(pieces, index.hidden)) {
    const o = original[0] as Piece;
    const forward = tr.isUserEvent("delete.forward");
    const step = stepDelete(state, index.hidden, forward ? o.from : o.to, forward);
    pieces = step ? split(widen(step, index.hidden), keep).pieces : [];
    // Backspace leaves the cursor where the deleted character was; Delete leaves it in place.
    insertAt[0] = forward || !step ? o.from : step.from;
    changed = true;
  }

  if (!changed) return tr;
  if (plainMove) return {};
  const changes: ChangeSpec[] = pieces.filter((p) => p.from !== p.to || p.insert !== "");
  const mine = ChangeSet.of(changes, state.doc.length, state.lineBreak);
  // A selection end in or at the edge of a change's result goes after that
  // change's inserted text, wherever the rule put it; any other end follows
  // the text it was in.
  const back = tr.changes.invertedDesc;
  const place = (pos: number): number => {
    const i = landed.findIndex((l) => l.from <= pos && pos <= l.to);
    const j = i >= 0 ? (owner[i] as number) : -1;
    const piece = widened[j];
    if (piece) return mine.mapPos(insertAt[j] as number, -1) + state.toText(piece.insert).length;
    return mine.mapPos(back.mapPos(pos, -1), 1);
  };
  const selection = EditorSelection.create(
    tr.newSelection.ranges.map((r) => EditorSelection.range(place(r.anchor), place(r.head))),
    tr.newSelection.mainIndex,
  );
  // Keep the transaction, with its user event, history and other
  // annotations, and follow it with a change that turns its result into the
  // result of the rule.
  const correction = tr.changes.invert(state.doc).compose(mine);
  return [tr, { changes: correction, selection, sequential: true }];
}

/** The edit rule and the clipboard filters, as one extension. */
export const editRule = [
  EditorState.transactionFilter.of(applyEditRule),
  EditorView.clipboardOutputFilter.of((text) => dropMarkers(text)),
  EditorView.clipboardInputFilter.of((text) => dropMarkers(text)),
];

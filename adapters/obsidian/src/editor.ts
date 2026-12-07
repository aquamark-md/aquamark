// SPDX-License-Identifier: MIT
/**
 * The editor side: note edits through @aquamark/codemirror's commands, and
 * each open editor's thread statuses.
 *
 * `review.ts` plans every note edit with core and hands the host the text
 * before and after, and the operation. When the note is open in an editor
 * that runs the extension, the host replays the operation with the
 * extension's command on the editor's state, checks that it gives exactly the
 * planned text, and dispatches that transaction, so the edit is one undoable
 * step and passes the extension's edit rule as its own command. Anything else
 * is refused, never patched up.
 */
import { AquaMarkError } from "@aquamark/core";
import {
  acceptSuggestion,
  addComment,
  addSuggestion,
  isRefusal,
  rejectSuggestion,
  threadStatus,
  type CommandResult,
  type ThreadStatus,
} from "@aquamark/codemirror";
import { Compartment, type EditorState, type Extension, type Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { changedSpan } from "./edit";
import type { DocumentEdit, EditOp } from "./review";

/** The extension's command for an operation. */
export function commandFor(state: EditorState, op: EditOp): CommandResult {
  switch (op.kind) {
    case "comment":
      return addComment(state, { from: op.range.start, to: op.range.end }, op.token);
    case "suggest":
      return addSuggestion(state, { from: op.range.start, to: op.range.end }, op.replacement, op.token);
    case "accept":
      return acceptSuggestion(state, op.token);
    case "reject":
      return rejectSuggestion(state, op.token);
  }
}

/**
 * The transaction that applies `edit` to `state` through the extension's
 * command. Refuses with `stale_document` when the editor no longer holds
 * `edit.before`, with the command's own code when it refuses, and with
 * `edit_mismatch` when its result is not `edit.after`.
 */
export function planTransaction(state: EditorState, edit: DocumentEdit & { op: EditOp }): Transaction {
  if (state.sliceDoc(0, state.doc.length) !== edit.before) {
    throw new AquaMarkError("stale_document", "the note changed after the edit was planned");
  }
  const result = commandFor(state, edit.op);
  if (isRefusal(result)) throw new AquaMarkError(result.refused, "the editor refused the edit");
  const { token: _token, ...spec } = result;
  const tr = state.update(spec);
  if (tr.newDoc.sliceString(0, tr.newDoc.length, state.lineBreak) !== edit.after) {
    throw new AquaMarkError("edit_mismatch", "the editor's edit differs from the planned one; nothing was written");
  }
  return tr;
}

/**
 * The transaction that puts `before` back when the editor still holds
 * exactly `after`, or null. It carries no user event, so the edit rule lets
 * it through as it is.
 */
export function rollbackTransaction(state: EditorState, before: string, after: string): Transaction | null {
  if (state.sliceDoc(0, state.doc.length) !== after) return null;
  const span = changedSpan(after, before);
  if (!span) return null;
  return state.update({ changes: { from: span.from, to: span.to, insert: span.insert } });
}

/** A thread's status for the editor, from the panel's model. */
export type StatusMap = ReadonlyMap<string, ThreadStatus>;

/**
 * Each editor's thread statuses, held in a compartment so they can change
 * per editor: a status map belongs to one note, and several notes can be
 * open at once.
 */
export class StatusSlot {
  private readonly compartment = new Compartment();
  private readonly applied = new WeakMap<EditorView, string>();

  /** The extension to register: no statuses until the first `update`. */
  extension(): Extension {
    return this.compartment.of(threadStatus.of(() => undefined));
  }

  /** Give `view` the statuses in `map`, dispatching only when they changed. */
  update(view: EditorView, map: StatusMap): void {
    const key = JSON.stringify([...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    if (this.applied.get(view) === key) return;
    this.applied.set(view, key);
    const copy = new Map(map);
    view.dispatch({ effects: this.compartment.reconfigure(threadStatus.of((token) => copy.get(token))) });
  }

  /** Forget what `view` was given, so the next `update` dispatches. */
  reset(view: EditorView): void {
    this.applied.delete(view);
  }
}

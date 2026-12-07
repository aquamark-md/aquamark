// SPDX-License-Identifier: MIT
/**
 * Commands. Each is a pure function from an editor state to a transaction
 * spec, or to `{ refused }` with the reason `@aquamark/core` gave.
 *
 * Each command runs the core function on the whole document, then emits one
 * change: the part between the longest common prefix and the longest common
 * suffix of the old and new text. Applying it gives exactly the text core
 * returned.
 *
 * The document is read with the state's line break (`EditorState.lineSeparator`),
 * so core sees the bytes a host would save.
 */
import { AquaMarkError, markers, placement } from "@aquamark/core";
import type { EditorState, Text, TransactionSpec } from "@codemirror/state";
import type { Command } from "@codemirror/view";
import { ownEdit } from "./edits.js";
import { newThreadToken } from "./facets.js";
import { selectedThread } from "./index-field.js";

/** A command's edit: a transaction spec, and the token of the thread it touched. */
export interface ThreadEdit extends TransactionSpec {
  token: string;
}

/**
 * A refusal. `refused` is the error code core gave (for example
 * `inside_code_block` or `inside_suggestion`), or `nothing_to_change` when
 * core reported that the operation changes nothing.
 */
export interface Refusal {
  refused: string;
}

export type CommandResult = ThreadEdit | Refusal;

/** A range of editor positions. A point has `from === to`. */
export interface EditorRange {
  from: number;
  to: number;
}

/** True when `result` is a refusal. */
export function isRefusal(result: CommandResult): result is Refusal {
  return typeof (result as Refusal).refused === "string";
}

/** Offsets in `doc.sliceString(0, length, lineBreak)` against editor positions. */
function offsets(doc: Text, lineBreak: string): { toOffset: (pos: number) => number; toPos: (offset: number) => number } {
  const extra = lineBreak.length - 1;
  if (extra === 0) return { toOffset: (p) => p, toPos: (o) => o };
  return {
    toOffset: (p) => p + extra * (doc.lineAt(p).number - 1),
    toPos: (o) => {
      // Find the line whose text, in the joined string, holds offset `o`.
      let lo = 1;
      let hi = doc.lines;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (doc.line(mid).from + extra * (mid - 1) <= o) lo = mid;
        else hi = mid - 1;
      }
      return o - extra * (lo - 1);
    },
  };
}

function edit(state: EditorState, token: string, compute: (text: string) => string | null): CommandResult {
  const lineBreak = state.lineBreak;
  const before = state.sliceDoc(0, state.doc.length);
  let after: string | null;
  try {
    after = compute(before);
  } catch (err) {
    if (err instanceof AquaMarkError) return { refused: err.code };
    throw err;
  }
  if (after === null || after === before) return { refused: "nothing_to_change" };

  const max = Math.min(before.length, after.length);
  let prefix = 0;
  while (prefix < max && before.charCodeAt(prefix) === after.charCodeAt(prefix)) prefix++;
  let suffix = 0;
  while (suffix < max - prefix && before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)) suffix++;
  // Never cut a line break of more than one character in two.
  if (lineBreak.length > 1) {
    const inBreak = (text: string, at: number): boolean => {
      for (let k = 1; k < lineBreak.length; k++) if (text.startsWith(lineBreak, at - k)) return true;
      return false;
    };
    while (prefix > 0 && (inBreak(before, prefix) || inBreak(after, prefix))) prefix--;
    while (suffix > 0 && (inBreak(before, before.length - suffix) || inBreak(after, after.length - suffix))) suffix--;
  }
  const { toPos } = offsets(state.doc, lineBreak);
  const from = toPos(prefix);
  const to = toPos(before.length - suffix);
  const insert = state.toText(after.slice(prefix, after.length - suffix));
  return { changes: { from, to, insert }, annotations: ownEdit.of(true), token };
}

function rangeOffsets(state: EditorState, range: EditorRange): { start: number; end: number } {
  const { toOffset } = offsets(state.doc, state.lineBreak);
  const clamp = (n: number): number => Math.min(Math.max(n, 0), state.doc.length);
  return { start: toOffset(clamp(range.from)), end: toOffset(clamp(range.to)) };
}

function tokenFor(state: EditorState, token: string | undefined): string {
  if (token !== undefined) return token;
  const source = state.facet(newThreadToken);
  return source ? source() : markers.mintToken();
}

/**
 * Add a comment on `range` (a point makes a point comment), with the token
 * given, else the `newThreadToken` facet's, else a new random one. The range
 * is adjusted as core's `placement.addComment` does (spec 5).
 */
export function addComment(state: EditorState, range: EditorRange, token?: string): CommandResult {
  const t = tokenFor(state, token);
  return edit(state, t, (text) => placement.addComment(text, rangeOffsets(state, range), t).text);
}

/**
 * Suggest replacing `range` with `replacement`. An empty range with text is
 * an insertion; an empty replacement is a deletion. Calls core's
 * `placement.addSuggestion`.
 */
export function addSuggestion(state: EditorState, range: EditorRange, replacement: string, token?: string): CommandResult {
  const t = tokenFor(state, token);
  return edit(state, t, (text) => placement.addSuggestion(text, rangeOffsets(state, range), replacement, t).text);
}

/** Accept the suggestion `token`: core's `markers.accept`. */
export function acceptSuggestion(state: EditorState, token: string): CommandResult {
  return edit(state, token, (text) => markers.accept(text, token));
}

/** Reject the suggestion `token`: core's `markers.reject`. */
export function rejectSuggestion(state: EditorState, token: string): CommandResult {
  return edit(state, token, (text) => markers.reject(text, token));
}

/** Remove every marker of `token`, keeping its text: core's `markers.remove`. */
export function removeThread(state: EditorState, token: string): CommandResult {
  return edit(state, token, (text) => markers.remove(text, token));
}

function run(result: CommandResult | null, dispatch: (spec: TransactionSpec) => void): boolean {
  if (result === null || isRefusal(result)) return false;
  dispatch(result);
  return true;
}

/** A view command: comment on the main selection. False when core refuses. */
export const commentOnSelection: Command = (view) =>
  run(addComment(view.state, view.state.selection.main), (spec) => view.dispatch(spec));

function onSelected(op: (state: EditorState, token: string) => CommandResult): Command {
  return (view) => {
    const token = selectedThread(view.state);
    return run(token === null ? null : op(view.state, token), (spec) => view.dispatch(spec));
  };
}

/** A view command: accept the suggestion the cursor is in. */
export const acceptSelectedSuggestion: Command = onSelected(acceptSuggestion);

/** A view command: reject the suggestion the cursor is in. */
export const rejectSelectedSuggestion: Command = onSelected(rejectSuggestion);

/** A view command: remove the markers of the thread the cursor is in. */
export const removeSelectedThread: Command = onSelected(removeThread);

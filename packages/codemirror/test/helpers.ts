// SPDX-License-Identifier: MIT
import { EditorState, type Extension, type TransactionSpec } from "@codemirror/state";
import { aquamark } from "../src/index.js";

export const T = "Kp4vQx9LmZ2a";
export const U = "Rt7wYb3NcH8e";

export const c = (tok: string, inner: string): string => `<!--mica:c:${tok}-->${inner}<!--/mica:c:${tok}-->`;
export const open = (tok: string): string => `<!--mica:c:${tok}-->`;
export const close = (tok: string): string => `<!--/mica:c:${tok}-->`;
export const ins = (tok: string, inner: string): string => `<!--mica:s+:${tok}-->${inner}<!--/mica:s:${tok}-->`;
export const del = (tok: string, inner: string): string => `<!--mica:s-:${tok}-->${inner}<!--/mica:s:${tok}-->`;

export function make(doc: string, extra: Extension = []): EditorState {
  return EditorState.create({ doc, extensions: [aquamark(), extra] });
}

/** Apply `spec` as a person's edit with `userEvent`. */
export function user(state: EditorState, userEvent: string, spec: TransactionSpec): EditorState {
  return state.update({ ...spec, userEvent }).state;
}

export function text(state: EditorState): string {
  return state.sliceDoc(0, state.doc.length);
}

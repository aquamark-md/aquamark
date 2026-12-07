// SPDX-License-Identifier: MIT
/**
 * An editor extension that makes a Markdown source editor aware of the
 * AquaMark format: markers are hidden, comments and suggestions are drawn,
 * edits never leave half a marker pair, and commands write exactly what
 * `@aquamark/core` writes.
 *
 * It has no file access and no UI framework. Writing thread lines is the
 * host's job; the host hears about the document through the facets below.
 */
import type { Extension } from "@codemirror/state";
import { atomicMarkers, decorationField, selectionReporter } from "./decorations.js";
import { editRule } from "./edits.js";
import { newThreadToken, threadSelected, threadStatus, type ThreadStatus } from "./facets.js";
import { markerIndex, selectedThreadField } from "./index-field.js";
import { baseTheme } from "./theme.js";

export interface AquaMarkOptions {
  /** Called when the cursor enters or leaves a thread. Same as providing `threadSelected`. */
  onThreadSelected?: (token: string | null) => void;
  /**
   * Each thread's status. Same as providing `threadStatus`. To change the
   * answers later, provide `threadStatus` through a `Compartment` instead.
   */
  threadStatus?: (token: string) => ThreadStatus | undefined;
  /** Where new tokens come from. Same as providing `newThreadToken`. */
  newThreadToken?: () => string;
  /** Include the default theme. Default true. */
  theme?: boolean;
}

/** The whole extension: marker index, decorations, atomic markers, the edit rule, clipboard filters and theme. */
export function aquamark(options: AquaMarkOptions = {}): Extension {
  const ext: Extension[] = [markerIndex, selectedThreadField, decorationField, atomicMarkers, editRule, selectionReporter];
  if (options.onThreadSelected) ext.push(threadSelected.of(options.onThreadSelected));
  if (options.threadStatus) ext.push(threadStatus.of(options.threadStatus));
  if (options.newThreadToken) ext.push(newThreadToken.of(options.newThreadToken));
  if (options.theme !== false) ext.push(baseTheme);
  return ext;
}

export { newThreadToken, threadSelected, threadStatus, type ThreadStatus } from "./facets.js";
export { selectedThread } from "./index-field.js";
export { dropMarkers } from "./edits.js";
export {
  acceptSelectedSuggestion,
  acceptSuggestion,
  addComment,
  addSuggestion,
  commentOnSelection,
  isRefusal,
  rejectSelectedSuggestion,
  rejectSuggestion,
  removeSelectedThread,
  removeThread,
  type CommandResult,
  type EditorRange,
  type Refusal,
  type ThreadEdit,
} from "./commands.js";

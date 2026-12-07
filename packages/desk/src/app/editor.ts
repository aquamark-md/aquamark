// SPDX-License-Identifier: MIT
/**
 * The source editor: the document's own text, with markers and guards
 * hidden by `@aquamark/codemirror`. The document is never re-serialised: the
 * editor keeps the file's line break, and every change the app makes is the
 * smallest replacement between the old text and the new.
 *
 * Positions: the editor counts a line break as one character, the file as
 * however many it has. `toOffset` and `toPos` convert.
 */
import { aquamark, threadStatus, type ThreadStatus } from "@aquamark/codemirror";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { Compartment, EditorState, Transaction, type Extension } from "@codemirror/state";
import { EditorView, keymap, type ViewUpdate } from "@codemirror/view";

/** The line break a text uses: `\r\n` when it holds one, else `\n`. */
export function lineBreakOf(text: string): string {
  return text.includes("\r\n") ? "\r\n" : "\n";
}

/** The file offset of an editor position. */
export function toOffset(state: EditorState, pos: number): number {
  const extra = state.lineBreak.length - 1;
  return extra === 0 ? pos : pos + (state.doc.lineAt(pos).number - 1) * extra;
}

/** The editor position of a file offset. An offset inside a line break maps to the break's start. */
export function toPos(state: EditorState, offset: number): number {
  const extra = state.lineBreak.length - 1;
  if (extra === 0) return Math.min(offset, state.doc.length);
  const text = state.sliceDoc();
  let pos = 0;
  let i = 0;
  while (i < offset && i < text.length) {
    if (text.startsWith(state.lineBreak, i)) {
      if (i + state.lineBreak.length > offset) break;
      i += state.lineBreak.length;
    } else {
      i++;
    }
    pos++;
  }
  return pos;
}

/** The smallest change from `before` to `after`, in file offsets. */
export function diff(before: string, after: string): { from: number; to: number; insert: string } | null {
  if (before === after) return null;
  let start = 0;
  const max = Math.min(before.length, after.length);
  while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start++;
  let endB = before.length;
  let endA = after.length;
  while (endB > start && endA > start && before.charCodeAt(endB - 1) === after.charCodeAt(endA - 1)) {
    endB--;
    endA--;
  }
  // Never split a line break or a surrogate pair.
  while (start > 0 && (isLow(before.charCodeAt(start)) || (before[start - 1] === "\r" && before[start] === "\n"))) start--;
  while (endB < before.length && endA < after.length && (isLow(before.charCodeAt(endB)) || (before[endB - 1] === "\r" && before[endB] === "\n"))) {
    endB++;
    endA++;
  }
  return { from: start, to: endB, insert: after.slice(start, endA) };
}

function isLow(c: number): boolean {
  return c >= 0xdc00 && c <= 0xdfff;
}

export interface EditorOptions {
  parent: HTMLElement;
  text: string;
  label: string;
  onChange(update: ViewUpdate): void;
  onThreadSelected(token: string | null): void;
  status(token: string): ThreadStatus | undefined;
  dark: boolean;
}

export interface Editor {
  view: EditorView;
  /** The text exactly as it would be written to the file. */
  text(): string;
  /** Replace the text with the smallest change, outside the undo history. */
  setText(next: string): void;
  /** Load a new document: a fresh state and an empty history. */
  load(text: string): void;
  /** The main selection, in file offsets. */
  selection(): { start: number; end: number };
  /** Select a range given in file offsets and scroll it into view. */
  select(start: number, end: number): void;
  /** Redraw thread styles after their statuses changed. */
  refreshStatus(): void;
  setDark(dark: boolean): void;
  destroy(): void;
}

export function createEditor(options: EditorOptions): Editor {
  const statusSlot = new Compartment();
  const themeSlot = new Compartment();
  const breakSlot = new Compartment();
  const themeOf = (dark: boolean): Extension =>
    EditorView.theme(
      {
        "&": { height: "100%", color: "var(--fg)", backgroundColor: "var(--editor-bg)" },
        "&.cm-focused": { outline: "2px solid var(--focus)", outlineOffset: "-2px" },
        ".cm-scroller": { fontFamily: "var(--mono)", fontSize: "0.95rem", lineHeight: "1.55" },
        ".cm-content": { padding: "0.75rem 0", caretColor: "var(--fg)" },
        ".cm-line": { padding: "0 1rem" },
        "&.cm-focused .cm-cursor": { borderLeftColor: "var(--fg)" },
        "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: "var(--selection)" },
      },
      { dark },
    );

  const extensions = (text: string): Extension[] => [
    breakSlot.of(EditorState.lineSeparator.of(lineBreakOf(text))),
    history(),
    keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ "aria-label": options.label, "aria-multiline": "true", spellcheck: "true" }),
    aquamark({ onThreadSelected: options.onThreadSelected }),
    statusSlot.of(threadStatus.of(options.status)),
    themeSlot.of(themeOf(options.dark)),
    EditorView.updateListener.of(options.onChange),
  ];

  // The editor lives in a shadow root, where its styles are constructed
  // style sheets rather than a style element, which the page's content
  // security policy (`style-src 'self'`) would refuse.
  const shadow = options.parent.shadowRoot ?? options.parent.attachShadow({ mode: "open" });
  const mount = document.createElement("div");
  mount.className = "editor-mount";
  mount.style.height = "100%";
  shadow.append(mount);
  const view = new EditorView({
    root: shadow,
    parent: mount,
    state: EditorState.create({ doc: options.text, extensions: extensions(options.text) }),
  });

  return {
    view,
    text: () => view.state.sliceDoc(),
    setText(next) {
      const state = view.state;
      const change = diff(state.sliceDoc(), next);
      if (!change) return;
      view.dispatch({
        changes: { from: toPos(state, change.from), to: toPos(state, change.to), insert: change.insert },
        annotations: Transaction.addToHistory.of(false),
      });
    },
    load(text) {
      view.setState(EditorState.create({ doc: text, extensions: extensions(text) }));
    },
    selection() {
      const r = view.state.selection.main;
      return { start: toOffset(view.state, r.from), end: toOffset(view.state, r.to) };
    },
    select(start, end) {
      const state = view.state;
      view.dispatch({ selection: { anchor: toPos(state, start), head: toPos(state, end) }, scrollIntoView: true });
    },
    refreshStatus() {
      view.dispatch({ effects: statusSlot.reconfigure(threadStatus.of(options.status)) });
    },
    setDark(dark) {
      view.dispatch({ effects: themeSlot.reconfigure(themeOf(dark)) });
    },
    destroy() {
      view.destroy();
    },
  };
}

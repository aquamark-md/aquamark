// SPDX-License-Identifier: MIT
/**
 * What the editor shows. Display never changes the document:
 *
 * - every paired marker is hidden with its guard, and is atomic for the
 *   cursor;
 * - a comment's text gets `am-anchor`, or `am-anchor-resolved` when the host
 *   says the thread is resolved, plus `am-anchor-selected` for the thread
 *   the cursor is in;
 * - the text of a suggested insertion gets `am-insert`, of a suggested
 *   deletion `am-delete`; a resolved suggestion adds `am-resolved`, and the
 *   selected one `am-anchor-selected`;
 * - a comment pair with nothing between is drawn as one small widget,
 *   `am-point`;
 * - an orphan marker stays visible as written, with `am-orphan`.
 */
import { RangeSet, StateField, type EditorState, type Range, type Transaction } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { threadSelected, threadStatus } from "./facets.js";
import { indexOf, markerIndex, selectedThreadField, selectedThread } from "./index-field.js";

class PointWidget extends WidgetType {
  constructor(
    readonly token: string,
    readonly className: string,
  ) {
    super();
  }
  override eq(other: PointWidget): boolean {
    return other.token === this.token && other.className === this.className;
  }
  toDOM(): HTMLElement {
    const span = document.createElement("span");
    span.className = this.className;
    span.setAttribute("aria-label", "comment");
    span.setAttribute("data-am-thread", this.token);
    return span;
  }
  override ignoreEvent(): boolean {
    return false;
  }
}

const hide = Decoration.replace({});
const orphan = Decoration.mark({ class: "am-orphan" });

function build(state: EditorState): DecorationSet {
  const index = indexOf(state);
  const status = state.facet(threadStatus);
  const selected = selectedThread(state);
  const out: Range<Decoration>[] = [];
  const points = new Set<number>();

  for (const s of index.segments) {
    const resolved = status(s.token) === "resolved";
    const chosen = s.token === selected ? " am-anchor-selected" : "";
    if (s.kind === "c") {
      const cls = (resolved ? "am-anchor-resolved" : "am-anchor") + chosen;
      if (s.innerStart === s.innerEnd) {
        out.push(Decoration.replace({ widget: new PointWidget(s.token, `am-point${resolved ? " am-anchor-resolved" : ""}${chosen}`) }).range(s.start, s.end));
        points.add(s.start);
        points.add(s.innerEnd);
        continue;
      }
      out.push(Decoration.mark({ class: cls, attributes: { "data-am-thread": s.token } }).range(s.innerStart, s.innerEnd));
      continue;
    }
    if (s.innerStart === s.innerEnd) continue;
    const cls = (s.kind === "s+" ? "am-insert" : "am-delete") + (resolved ? " am-resolved" : "") + chosen;
    out.push(Decoration.mark({ class: cls, attributes: { "data-am-thread": s.token } }).range(s.innerStart, s.innerEnd));
  }
  for (const m of index.hidden) if (!points.has(m.from)) out.push(hide.range(m.from, m.to));
  for (const m of index.orphans) out.push(orphan.range(m.from, m.to));
  return Decoration.set(out, true);
}

function statusChanged(tr: Transaction): boolean {
  return tr.startState.facet(threadStatus) !== tr.state.facet(threadStatus);
}

export const decorationField = StateField.define<DecorationSet>({
  create: build,
  update: (value, tr) =>
    tr.docChanged || statusChanged(tr) || tr.startState.field(selectedThreadField, false) !== tr.state.field(selectedThreadField, false)
      ? build(tr.state)
      : value,
  provide: (f) => EditorView.decorations.from(f),
});

/**
 * Hidden markers are atomic: the cursor steps over them, and deletions take
 * them whole. A point comment's two markers are one atomic range, so the
 * cursor never stands between them.
 */
export const atomicMarkers = EditorView.atomicRanges.of((view) => {
  const index = view.state.field(markerIndex, false);
  if (!index) return RangeSet.empty;
  const pointAt = new Map<number, number>();
  for (const s of index.segments) if (s.kind === "c" && s.innerStart === s.innerEnd) pointAt.set(s.start, s.end);
  const ranges: Range<Decoration>[] = [];
  for (const m of index.hidden) {
    const end = pointAt.get(m.from);
    if (end !== undefined) ranges.push(hide.range(m.from, end));
    else if ((ranges[ranges.length - 1]?.to ?? -1) < m.to) ranges.push(hide.range(m.from, m.to));
  }
  return RangeSet.of(ranges, true);
});

/** Tells the host which thread is selected, after each update that changes it. */
export const selectionReporter = ViewPlugin.fromClass(
  class {
    last: string | null;
    constructor(view: EditorView) {
      this.last = selectedThread(view.state);
      if (this.last !== null) this.report(view, this.last);
    }
    update(u: ViewUpdate): void {
      const now = selectedThread(u.state);
      if (now === this.last) return;
      this.last = now;
      this.report(u.view, now);
    }
    report(view: EditorView, token: string | null): void {
      const callbacks = view.state.facet(threadSelected);
      if (callbacks.length === 0) return;
      // Never call out during an update: a callback may dispatch.
      queueMicrotask(() => {
        for (const cb of callbacks) cb(token);
      });
    }
  },
);

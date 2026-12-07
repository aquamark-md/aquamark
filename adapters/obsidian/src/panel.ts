// SPDX-License-Identifier: MIT
/**
 * The side panel: the threads of the note last shown in an editor. It draws a
 * `PanelModel` and hands button presses back to the plugin; it reads and
 * writes nothing itself.
 */
import { ItemView, type WorkspaceLeaf } from "obsidian";
import { authorLabel, type PanelAction, type PanelModel, type PanelThread } from "./model";

export const VIEW_TYPE_THREADS = "aquamark-threads";

/** What the panel shows: a note's model, or a reason there is none. */
export type PanelState =
  | { kind: "empty"; message: string }
  | { kind: "threads"; path: string; model: PanelModel; copies: number };

/** What the panel asks of the plugin. */
export interface PanelHost {
  runAction(path: string, token: string, action: PanelAction): void;
  /** Called when the app opens the view, which may be long after the leaf was made (deferred views). */
  refresh(): void;
  /** Select the thread's text in the note's editor. */
  reveal(path: string, token: string): void;
}

const STATUS_TEXT: Record<PanelThread["status"], string> = {
  open: "Open",
  resolved: "Resolved",
  accepted: "Accepted",
  rejected: "Rejected",
};

const ACTION_TEXT: Record<PanelAction, string> = {
  reply: "Reply",
  resolve: "Resolve",
  reopen: "Reopen",
  accept: "Accept",
  reject: "Reject",
};

const SHAPE_TEXT: Record<string, string> = {
  comment: "Comment",
  point: "Comment",
  insert: "Suggested insertion",
  delete: "Suggested deletion",
  replace: "Suggested replacement",
};

export class ThreadsView extends ItemView {
  private readonly host: PanelHost;
  private state: PanelState = { kind: "empty", message: "Open a note to see its threads." };
  /** The thread the editor's cursor is in, highlighted here. */
  private selected: string | null = null;
  private readonly boxes = new Map<string, HTMLElement>();

  constructor(leaf: WorkspaceLeaf, host: PanelHost) {
    super(leaf);
    this.host = host;
  }

  override getViewType(): string {
    return VIEW_TYPE_THREADS;
  }

  override getDisplayText(): string {
    return "Review threads";
  }

  override getIcon(): string {
    return "messages-square";
  }

  override async onOpen(): Promise<void> {
    this.draw();
    this.host.refresh();
  }

  override async onClose(): Promise<void> {
    this.contentEl.empty();
  }

  /** The path of the note shown, or null. */
  get path(): string | null {
    return this.state.kind === "threads" ? this.state.path : null;
  }

  show(state: PanelState): void {
    this.state = state;
    this.draw();
  }

  /** Highlight the thread the editor's cursor is in, or none. */
  highlight(token: string | null): void {
    if (token === this.selected) return;
    if (this.selected !== null) this.boxes.get(this.selected)?.removeClass("am-selected");
    this.selected = token;
    const box = token === null ? undefined : this.boxes.get(token);
    if (box) {
      box.addClass("am-selected");
      box.scrollIntoView({ block: "nearest" });
    }
  }

  private draw(): void {
    const root = this.contentEl;
    root.empty();
    this.boxes.clear();
    root.addClass("am-panel");
    const state = this.state;
    if (state.kind === "empty") {
      root.createDiv({ cls: "am-empty", text: state.message });
      return;
    }
    const { model } = state;
    if (state.copies > 0) {
      root.createDiv({
        cls: "am-note",
        text: `${state.copies} conflict ${state.copies === 1 ? "copy" : "copies"} of the comments file found; their lines are shown and merged on the next write.`,
      });
    }
    if (model.threads.length === 0) root.createDiv({ cls: "am-empty", text: "This note has no threads." });
    for (const t of model.threads) this.drawThread(root, state.path, t);
    const notes: string[] = [];
    if (model.skipped > 0) notes.push(`${model.skipped} unreadable ${model.skipped === 1 ? "line" : "lines"} skipped`);
    if (model.unknown > 0) notes.push(`${model.unknown} ${model.unknown === 1 ? "line" : "lines"} of another kind kept`);
    if (model.orphans > 0) notes.push(`${model.orphans} unpaired ${model.orphans === 1 ? "marker" : "markers"} in the note`);
    if (notes.length > 0) root.createDiv({ cls: "am-note", text: notes.join(" · ") });
  }

  private drawThread(root: HTMLElement, path: string, t: PanelThread): void {
    const box = root.createDiv({ cls: ["am-thread", `am-status-${t.status}`] });
    this.boxes.set(t.token, box);
    if (!t.anchored) box.addClass("am-detached");
    if (t.token === this.selected) box.addClass("am-selected");
    if (t.anchored) {
      box.addClass("am-clickable");
      box.setAttr("title", "Go to the text");
      box.addEventListener("click", () => this.host.reveal(path, t.token));
    }
    const head = box.createDiv({ cls: "am-thread-head" });
    head.createSpan({ cls: "am-kind", text: t.shape ? (SHAPE_TEXT[t.shape] ?? "Thread") : "Thread" });
    head.createSpan({ cls: ["am-badge", `am-badge-${t.status}`], text: STATUS_TEXT[t.status] });
    head.createSpan({ cls: ["am-badge", t.anchored ? "am-badge-anchored" : "am-badge-detached"], text: t.anchored ? "Anchored" : "Detached" });

    if (t.suggestion) {
      const s = box.createDiv({ cls: "am-suggestion" });
      if (t.suggestion.deleted !== "") {
        const row = s.createDiv({ cls: "am-row" });
        row.createSpan({ cls: "am-label", text: "Old" });
        row.createSpan({ cls: "am-del", text: t.suggestion.deleted });
      }
      if (t.suggestion.inserted !== "") {
        const row = s.createDiv({ cls: "am-row" });
        row.createSpan({ cls: "am-label", text: "New" });
        row.createSpan({ cls: "am-ins", text: t.suggestion.inserted });
      }
    } else if (t.text !== null && t.text !== "") {
      box.createDiv({ cls: "am-quote", text: t.text });
    } else if (!t.anchored && t.quote) {
      box.createDiv({ cls: "am-quote", text: t.quote });
    }
    if (t.heading) box.createDiv({ cls: "am-heading", text: t.heading });

    const list = box.createDiv({ cls: "am-comments" });
    for (const c of t.comments) {
      const item = list.createDiv({ cls: "am-comment" });
      const meta = item.createDiv({ cls: "am-meta" });
      // Names are claims (spec 7.3): plain text as written, never marked verified.
      meta.createSpan({ cls: "am-author", text: authorLabel(c) });
      meta.createSpan({ cls: "am-time", text: c.edited ? `${c.ts} (edited)` : c.ts });
      item.createDiv({ cls: "am-body", text: c.body });
    }

    const actions = box.createDiv({ cls: "am-actions" });
    for (const a of t.actions) {
      const button = actions.createEl("button", { cls: "am-action", text: ACTION_TEXT[a] });
      button.addEventListener("click", (evt) => {
        // The box around it goes to the text on a click; a button only acts.
        evt.stopPropagation();
        this.host.runAction(path, t.token, a);
      });
    }
  }
}

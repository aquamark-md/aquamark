// SPDX-License-Identifier: MIT
/**
 * The plugin: settings, commands, the threads panel and the rename handler,
 * over the pure logic in `review.ts`, `rename.ts` and `model.ts`.
 *
 * Sidecars are read and written through the app's file adapter, because the
 * app leaves `.mica/` folders out of its vault index. A note open in an editor
 * is changed through that editor, with @aquamark/codemirror's own commands, so
 * the change can be undone; any other note through `Vault.process`. Nothing
 * here uses the network or any file outside the vault, and nothing logs note
 * text, comment bodies or names.
 */
import { aquamark } from "@aquamark/codemirror";
import { AquaMarkError, markers, type FileStore } from "@aquamark/core";
import { EditorView, ViewPlugin } from "@codemirror/view";
import { MarkdownView, Notice, Plugin, TFile, editorInfoField, normalizePath, type Editor, type WorkspaceLeaf } from "obsidian";
import { changedSpan } from "./edit";
import { StatusSlot, planTransaction, rollbackTransaction } from "./editor";
import { FormModal } from "./modals";
import { threadStatuses, threadsForPanel, type PanelAction } from "./model";
import { ThreadsView, VIEW_TYPE_THREADS, type PanelState } from "./panel";
import { followRename } from "./rename";
import * as review from "./review";
import { AquaMarkSettingTab, readSettings, type AquaMarkSettings } from "./settings";
import { adapterStore } from "./store";

/** How often the open panel checks the shown note's comments file for lines another writer appended. */
const POLL_MS = 2000;

/** What to tell a person for each refusal. Messages name no text, body or name. */
const MESSAGES: Record<string, string> = {
  actor_required: "Set your name in the plugin's settings first.",
  actor_too_long: "Your name in the settings is too long.",
  ambiguous_sidecar: "More than one comments folder fits this note. Nothing was written: remove or rename the one that does not belong.",
  unsupported_document: "Comments and suggestions cannot be written into an .mdx file.",
  stale_document: "The note changed while the action ran. Nothing was written; try again.",
  thread_not_found: "That thread is not in this note.",
  already_decided: "That suggestion was already accepted or rejected.",
  not_a_suggestion: "That thread is a comment, not a suggestion.",
  detached: "That suggestion's markers are no longer in the note.",
  body_required: "Write some text first.",
  body_too_long: "The comment is longer than 4,000 characters.",
  file_too_large: "The comments file is at its size limit (2 MiB).",
  not_confirmed: "The comments file could not be confirmed after writing. Check that the vault folder is writable.",
  inside_code_block: "A marker cannot go inside a code block.",
  inside_front_matter: "A marker cannot go inside the note's properties.",
  inside_tag: "A marker cannot go inside a tag.",
  inside_suggestion: "That range overlaps a pending suggestion.",
  table_structure: "A marker cannot go into a table's structure.",
  empty_range: "Select some text, or type the text to insert.",
  marker_in_text: "The suggested text holds a marker.",
  out_of_bounds: "The selection is outside the note.",
  nothing_to_change: "That change would leave the note as it is.",
  edit_mismatch: "The editor would have made a different change than planned. Nothing was written.",
};

/** True when the app's editor has what @aquamark/codemirror needs: the clipboard filters of @codemirror/view 6.33. */
export function editorSupportsExtension(): boolean {
  return typeof (EditorView as unknown as Record<string, unknown>).clipboardInputFilter !== "undefined";
}

function describe(err: unknown): string {
  if (err instanceof AquaMarkError) return MESSAGES[err.code] ?? `The action was refused (${err.code}).`;
  return "The action failed.";
}

type ThreadAction = "reply" | "resolve" | "reopen" | "accept" | "reject";

export default class AquaMarkPlugin extends Plugin {
  override settings: AquaMarkSettings = readSettings(null);
  private store!: FileStore;
  /** The note the panel follows: the last one shown in an editor. */
  private shownPath: string | null = null;
  /** The panel's last view of the comments file, to notice another writer's lines. */
  private seen = "";
  private refreshTimer: number | null = null;
  /** Editors running the extension, so edits and statuses can reach them. */
  private readonly views = new Set<EditorView>();
  private readonly statuses = new StatusSlot();
  private extensionOn = false;
  private statusTimer: number | null = null;
  /** The comments file of each open note as the editors last saw it. */
  private readonly statusSeen = new Map<string, string>();

  override async onload(): Promise<void> {
    this.settings = readSettings(await this.loadData());
    this.store = adapterStore(this.app.vault.adapter, normalizePath);

    this.registerView(
      VIEW_TYPE_THREADS,
      (leaf) =>
        new ThreadsView(leaf, {
          runAction: (path, token, action) => this.runPanelAction(path, token, action),
          refresh: () => void this.refreshPanel(),
          reveal: (path, token) => this.reveal(path, token),
        }),
    );
    this.addSettingTab(new AquaMarkSettingTab(this.app, this));

    // Editor extension: markers hidden, anchors and suggestions drawn, the edit rule.
    if (editorSupportsExtension()) {
      this.extensionOn = true;
      this.registerEditorExtension([
        aquamark({ onThreadSelected: (token) => this.highlight(token) }),
        this.statuses.extension(),
        this.viewTracker(),
      ]);
    } else {
      new Notice(
        "AquaMark: this version of the app's editor is too old for the editor extension, so markers stay visible while editing. Comments, suggestions and the threads panel still work.",
      );
    }

    this.addCommand({ id: "show-threads", name: "Show review threads", callback: () => void this.showPanel() });
    this.addCommand({
      id: "comment-on-selection",
      name: "Comment on selection",
      editorCallback: (editor, ctx) => {
        if (ctx.file) this.commentOnSelection(editor, ctx.file);
      },
    });
    this.addCommand({
      id: "suggest-change",
      name: "Suggest a change to the selection",
      editorCallback: (editor, ctx) => {
        if (ctx.file) this.suggestChange(editor, ctx.file);
      },
    });
    const threadCommands: [ThreadAction, string][] = [
      ["reply", "Reply to the thread at the cursor"],
      ["resolve", "Resolve the thread at the cursor"],
      ["reopen", "Reopen the thread at the cursor"],
      ["accept", "Accept the suggestion at the cursor"],
      ["reject", "Reject the suggestion at the cursor"],
    ];
    for (const [action, name] of threadCommands) {
      this.addCommand({
        id: `${action}-at-cursor`,
        name,
        editorCallback: (editor, ctx) => {
          if (!ctx.file) return;
          const token = review.threadAt(editor.getValue(), editor.posToOffset(editor.getCursor()));
          if (token === null) {
            new Notice("Place the cursor in a comment or a suggestion, or use the review threads panel.");
            return;
          }
          this.runThreadAction(ctx.file.path, token, action);
        },
      });
    }

    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (file instanceof TFile) void this.followRename(file, oldPath);
      }),
    );
    this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.followActiveNote()));
    this.registerEvent(
      this.app.workspace.on("file-open", () => {
        this.followActiveNote();
        this.scheduleStatuses();
      }),
    );
    this.registerEvent(
      this.app.workspace.on("editor-change", (_editor, info) => {
        if (info.file && info.file.path === this.shownPath) this.scheduleRefresh();
      }),
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (file.path === this.shownPath) this.scheduleRefresh();
      }),
    );
    this.registerInterval(window.setInterval(() => void this.pollSidecar(), POLL_MS));
    this.app.workspace.onLayoutReady(() => this.followActiveNote());
  }

  override onunload(): void {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    if (this.statusTimer !== null) window.clearTimeout(this.statusTimer);
    this.views.clear();
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  // -------------------------------------------------------------------------
  // Notes and editors
  // -------------------------------------------------------------------------

  /** The leaf whose editor shows `path`: the active one first, then any other open one. */
  private leafFor(path: string): WorkspaceLeaf | null {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (active?.file?.path === path) return active.leaf;
    for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
      const view = leaf.view;
      if (view instanceof MarkdownView && view.file?.path === path) return leaf;
    }
    return null;
  }

  /** The editor showing `path`, or null. */
  private editorFor(path: string): Editor | null {
    const view = this.leafFor(path)?.view;
    return view instanceof MarkdownView ? view.editor : null;
  }

  /** The note an editor view shows, from the app's own state field. */
  private static pathOf(view: EditorView): string | null {
    return view.state.field(editorInfoField, false)?.file?.path ?? null;
  }

  /** An editor view running the extension that shows `path`: one with focus first. */
  private viewFor(path: string): EditorView | null {
    let found: EditorView | null = null;
    for (const view of this.views) {
      if (AquaMarkPlugin.pathOf(view) !== path) continue;
      if (view.hasFocus) return view;
      found ??= view;
    }
    return found;
  }

  /** Tracks the editor views the extension runs in, and gives each new one its note's statuses. */
  private viewTracker(): ViewPlugin<{ destroy(): void }> {
    const views = this.views;
    const schedule = (): void => this.scheduleStatuses();
    return ViewPlugin.define((view) => {
      views.add(view);
      schedule();
      return {
        destroy: () => {
          views.delete(view);
        },
      };
    });
  }

  /** The note's text as the person sees it: from its editor when open, else from the vault. */
  private async readNote(path: string): Promise<string> {
    const editor = this.editorFor(path);
    if (editor) return editor.getValue();
    const file = this.app.vault.getFileByPath(path);
    if (!file) throw new AquaMarkError("not_found", "the note does not exist");
    return this.app.vault.read(file);
  }

  /** Replace `before` with `after` in an editor, over the smallest changed span, as one undoable change. */
  private static edit(editor: Editor, before: string, after: string): void {
    const span = changedSpan(before, after);
    if (!span) return;
    editor.transaction({ changes: [{ from: editor.offsetToPos(span.from), to: editor.offsetToPos(span.to), text: span.insert }] });
  }

  /**
   * How a note is changed. Open in an editor running the extension: through
   * the extension's command for the same operation, checked to give exactly
   * the planned text. Open in another editor: over the smallest changed span,
   * then checked. Not open: through `Vault.process`. Every way refuses a
   * stale note (spec 8.5).
   */
  private writer(): review.DocumentWriter {
    const stale = (): AquaMarkError => new AquaMarkError("stale_document", "the note changed after the edit was planned");
    const apply = async (e: review.DocumentEdit): Promise<void> => {
      const view = this.extensionOn && e.op ? this.viewFor(e.path) : null;
      if (view && e.op) {
        view.dispatch(planTransaction(view.state, { ...e, op: e.op }));
        return;
      }
      const editor = this.editorFor(e.path);
      if (editor) {
        if (editor.getValue() !== e.before) throw stale();
        AquaMarkPlugin.edit(editor, e.before, e.after);
        if (editor.getValue() !== e.after) {
          AquaMarkPlugin.edit(editor, editor.getValue(), e.before);
          throw new AquaMarkError("edit_mismatch", "the editor changed the edit; it was undone");
        }
        return;
      }
      const file = this.app.vault.getFileByPath(e.path);
      if (!file) throw new AquaMarkError("not_found", "the note does not exist");
      await this.app.vault.process(file, (data) => {
        if (data !== e.before) throw stale();
        return e.after;
      });
    };
    return {
      apply,
      rollback: async (e) => {
        try {
          const view = this.extensionOn ? this.viewFor(e.path) : null;
          const tr = view ? rollbackTransaction(view.state, e.before, e.after) : null;
          if (view && tr) {
            view.dispatch(tr);
            return;
          }
          await apply({ path: e.path, before: e.after, after: e.before });
        } catch {
          // Someone changed the note since; it is left as it is.
        }
      },
    };
  }

  private env(): review.ReviewEnv {
    return { store: this.store, actorName: this.settings.actorName, writer: this.writer() };
  }

  /** Run an action, tell the person how it went, and refresh the panel. */
  private async run(path: string, what: string, action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
      new Notice(what);
    } catch (err) {
      new Notice(describe(err));
    }
    if (path === this.shownPath) await this.refreshPanel();
    this.scheduleStatuses();
  }

  // -------------------------------------------------------------------------
  // Commands
  // -------------------------------------------------------------------------

  private selection(editor: Editor): { start: number; end: number } {
    const a = editor.posToOffset(editor.getCursor("from"));
    const b = editor.posToOffset(editor.getCursor("to"));
    return { start: Math.min(a, b), end: Math.max(a, b) };
  }

  private refuseWithoutActor(): boolean {
    if (this.settings.actorName.trim() !== "") return false;
    new Notice(MESSAGES.actor_required ?? "");
    return true;
  }

  private commentOnSelection(editor: Editor, file: TFile): void {
    if (this.refuseWithoutActor()) return;
    const text = editor.getValue();
    const range = this.selection(editor);
    new FormModal(this.app, {
      title: "Comment on selection",
      fields: [{ key: "body", name: "Comment", required: true }],
      submit: "Comment",
      onSubmit: (v) => void this.run(file.path, "Comment added.", () => review.addComment(this.env(), { path: file.path, text }, range, v.body ?? "")),
    }).open();
  }

  private suggestChange(editor: Editor, file: TFile): void {
    if (this.refuseWithoutActor()) return;
    const text = editor.getValue();
    const range = this.selection(editor);
    new FormModal(this.app, {
      title: "Suggest a change",
      fields: [
        {
          key: "replacement",
          name: "New text",
          description: "Leave it empty to suggest deleting the selection. With nothing selected, this text is suggested as an insertion at the cursor.",
          value: text.slice(range.start, range.end),
        },
        { key: "body", name: "Comment", description: "Optional." },
      ],
      submit: "Suggest",
      onSubmit: (v) =>
        void this.run(file.path, "Suggestion added.", () =>
          review.addSuggestion(this.env(), { path: file.path, text }, range, v.replacement ?? "", v.body ?? null),
        ),
    }).open();
  }

  private runThreadAction(path: string, token: string, action: ThreadAction): void {
    if (this.refuseWithoutActor()) return;
    if (action === "reply") {
      new FormModal(this.app, {
        title: "Reply",
        fields: [{ key: "body", name: "Reply", required: true }],
        submit: "Reply",
        onSubmit: (v) =>
          void this.run(path, "Reply added.", async () => review.reply(this.env(), { path, text: await this.readNote(path) }, token, v.body ?? "")),
      }).open();
      return;
    }
    const done: Record<Exclude<ThreadAction, "reply">, string> = {
      resolve: "Thread resolved.",
      reopen: "Thread reopened.",
      accept: "Suggestion accepted.",
      reject: "Suggestion rejected.",
    };
    void this.run(path, done[action], async () => {
      const target = { path, text: await this.readNote(path) };
      return review[action](this.env(), target, token);
    });
  }

  private runPanelAction(path: string, token: string, action: PanelAction): void {
    this.runThreadAction(path, token, action);
  }

  // -------------------------------------------------------------------------
  // Rename and move
  // -------------------------------------------------------------------------

  private async followRename(file: TFile, oldPath: string): Promise<void> {
    try {
      const text = await this.app.vault.read(file);
      const outcome = await followRename(this.store, oldPath, file.path, text);
      if (outcome.status === "collision") {
        new Notice("The note's comments folder was not moved: the new folder already has one with the same key.");
      } else if (outcome.status === "ambiguous_sidecar") {
        new Notice("The note's comments folder was not moved: more than one fits it.");
      }
    } catch (err) {
      new Notice(`The note's comments folder could not follow it. ${describe(err)}`);
    }
    if (this.shownPath === oldPath) this.shownPath = file.path;
    if (this.shownPath === file.path) await this.refreshPanel();
    this.scheduleStatuses();
  }

  // -------------------------------------------------------------------------
  // The panel
  // -------------------------------------------------------------------------

  private panels(): ThreadsView[] {
    return this.app.workspace
      .getLeavesOfType(VIEW_TYPE_THREADS)
      .map((leaf) => leaf.view)
      .filter((v): v is ThreadsView => v instanceof ThreadsView);
  }

  async showPanel(): Promise<void> {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_THREADS)[0] ?? null;
    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      if (!leaf) return;
      await leaf.setViewState({ type: VIEW_TYPE_THREADS, active: true });
    }
    await workspace.revealLeaf(leaf);
    await this.refreshPanel();
  }

  private followActiveNote(): void {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const path = view?.file?.path ?? null;
    if (path === null || path === this.shownPath) return;
    this.shownPath = path;
    void this.refreshPanel();
  }

  private scheduleRefresh(): void {
    if (this.refreshTimer !== null) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      void this.refreshPanel();
    }, 300);
  }

  /** What the panel would show for the followed note. */
  private async panelState(): Promise<PanelState> {
    const path = this.shownPath;
    if (path === null) return { kind: "empty", message: "Open a note to see its threads." };
    try {
      const text = await this.readNote(path);
      const sidecar = await review.lookupSidecar(this.store, path);
      const state = await review.readSidecar(this.store, sidecar);
      this.seen = await this.signature(path);
      return { kind: "threads", path, model: threadsForPanel(state.folded, text), copies: state.copies.length };
    } catch (err) {
      return { kind: "empty", message: describe(err) };
    }
  }

  private async refreshPanel(): Promise<void> {
    const panels = this.panels();
    if (panels.length === 0) return;
    const state = await this.panelState();
    for (const p of panels) p.show(state);
  }

  /** Sizes of the shown note's comments file and its conflict copies: they only grow while lines are appended. */
  private async signature(path: string): Promise<string> {
    const sidecar = await review.lookupSidecar(this.store, path);
    if (!sidecar) return "none";
    const parts = [sidecar.dir, String(await this.store.size(sidecar.commentsPath))];
    for (const copy of await review.conflictCopies(this.store, sidecar)) parts.push(copy, String(await this.store.size(copy)));
    return parts.join("|");
  }

  /**
   * Another writer may append to a comments file while its note is open.
   * While the panel is open, refresh it, and the open editors' statuses, when
   * one changed. The app sends no event for files in dot folders.
   */
  private async pollSidecar(): Promise<void> {
    if (this.panels().length === 0) return;
    try {
      if (this.shownPath !== null && (await this.signature(this.shownPath)) !== this.seen) {
        await this.refreshPanel();
      }
      let changed = false;
      for (const path of this.openPaths()) {
        const sig = await this.signature(path);
        if (this.statusSeen.get(path) !== sig) changed = true;
      }
      if (changed) await this.syncStatuses();
    } catch {
      // The next refresh reports the problem.
    }
  }

  // -------------------------------------------------------------------------
  // The editor extension
  // -------------------------------------------------------------------------

  /** The cursor entered a thread, or left one: highlight it in the panel. */
  private highlight(token: string | null): void {
    for (const p of this.panels()) p.highlight(token);
  }

  /** Select a thread's text in the note's editor, from the panel. */
  private reveal(path: string, token: string): void {
    const leaf = this.leafFor(path);
    const editor = this.editorFor(path);
    if (!leaf || !editor) {
      new Notice("Open the note to go to this thread.");
      return;
    }
    const segs = markers.scan(editor.getValue()).segments.filter((seg) => seg.token === token);
    const first = segs[0];
    const last = segs[segs.length - 1];
    if (!first || !last) {
      new Notice("This thread's markers are no longer in the note.");
      return;
    }
    this.app.workspace.setActiveLeaf(leaf, { focus: true });
    const from = editor.offsetToPos(first.innerStart);
    const to = editor.offsetToPos(last.innerEnd);
    editor.setSelection(from, to);
    editor.scrollIntoView({ from, to }, true);
    editor.focus();
    this.highlight(token);
  }

  /** The notes open in editors running the extension. */
  private openPaths(): Set<string> {
    const out = new Set<string>();
    for (const view of this.views) {
      const path = AquaMarkPlugin.pathOf(view);
      if (path !== null) out.add(path);
    }
    return out;
  }

  private scheduleStatuses(): void {
    if (!this.extensionOn) return;
    if (this.statusTimer !== null) window.clearTimeout(this.statusTimer);
    this.statusTimer = window.setTimeout(() => {
      this.statusTimer = null;
      void this.syncStatuses();
    }, 50);
  }

  /**
   * Give every open editor the statuses of its own note's threads. Statuses
   * belong to one note, so each editor view's compartment is reconfigured on
   * its own, and only when its map changed.
   */
  private async syncStatuses(): Promise<void> {
    const byPath = new Map<string, Map<string, "open" | "resolved" | "accepted" | "rejected">>();
    for (const path of this.openPaths()) {
      try {
        const sidecar = await review.lookupSidecar(this.store, path);
        const state = await review.readSidecar(this.store, sidecar);
        byPath.set(path, threadStatuses(state.folded));
        this.statusSeen.set(path, await this.signature(path));
      } catch {
        byPath.set(path, new Map());
      }
    }
    for (const view of this.views) {
      const path = AquaMarkPlugin.pathOf(view);
      this.statuses.update(view, (path !== null ? byPath.get(path) : undefined) ?? new Map());
    }
  }
}

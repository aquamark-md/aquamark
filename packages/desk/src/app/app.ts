// SPDX-License-Identifier: MIT
/**
 * The app: the folder's documents, the open document's source and preview,
 * and saving. Everything goes through the host's storage.
 */
import type { ViewUpdate } from "@codemirror/view";
import { isStorageError } from "../storage/types.js";
import { ask, prompt } from "./dialogs.js";
import { h, replace } from "./dom.js";
import { createEditor, type Editor } from "./editor.js";
import type { Host } from "./host.js";
import { getPref, setPref } from "./prefs.js";
import { renderPreview, type Rendered } from "./preview.js";
import { OpenDocument } from "./session.js";
import { documentTree, type FolderNode, type TreeNode } from "./tree.js";

/** How often the open document is checked for changes by other programs, while the page is visible. */
export const POLL_MS = 2000;
/** The longest name the app accepts, as the command does. */
export const MAX_NAME = 200;

type Theme = "system" | "light" | "dark";

export class App {
  readonly host: Host;
  readonly root: HTMLElement;
  doc: OpenDocument | null = null;
  editor: Editor | null = null;
  private name: string | null = null;
  private dirty = false;
  /** True while a write is under way; polling and other writes wait. */
  protected busy = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private rendered: Rendered | null = null;
  private previewTimer: ReturnType<typeof setTimeout> | null = null;
  private conflictShown = false;

  readonly els = {
    files: h("nav", { class: "files", "aria-label": "Documents" }),
    title: h("h2", { class: "doc-title", id: "doc-title" }, "No document open"),
    state: h("span", { class: "doc-state", "aria-live": "polite" }),
    save: h("button", { type: "button", disabled: true, title: "Save (Ctrl+S)" }, "Save"),
    previewToggle: h("button", { type: "button", "aria-pressed": "true" }, "Preview"),
    banner: h("div", { class: "banner", role: "alert", hidden: true }),
    editorPane: h("div", { class: "editor-pane" }),
    previewPane: h("section", { class: "preview-pane", "aria-label": "Preview", tabindex: "0" }),
    tools: h("div", { class: "doc-tools" }),
    side: h("aside", { class: "side", "aria-label": "Review" }),
    nameButton: h("button", { type: "button", class: "name-button" }),
    themeButton: h("button", { type: "button", class: "theme-button" }),
    live: h("div", { class: "visually-hidden", "aria-live": "polite" }),
    empty: h("p", { class: "empty" }, "Choose a document on the left."),
  };

  constructor(host: Host, root: HTMLElement) {
    this.host = host;
    this.root = root;
  }

  async start(): Promise<void> {
    const e = this.els;
    const theme = (getPref("theme") as Theme | null) ?? "system";
    this.applyTheme(theme);
    e.themeButton.addEventListener("click", () => {
      const order: Theme[] = ["system", "light", "dark"];
      const next = order[(order.indexOf(this.theme()) + 1) % order.length] as Theme;
      setPref("theme", next);
      this.applyTheme(next);
    });
    e.nameButton.addEventListener("click", () => void this.askName(true));
    e.save.addEventListener("click", () => void this.save());
    e.previewToggle.addEventListener("click", () => this.setPreview(e.previewToggle.getAttribute("aria-pressed") !== "true"));

    const leave = this.host.leave ? h("button", { type: "button", onclick: () => this.host.leave?.() }, "Close folder") : null;
    replace(
      this.root,
      h(
        "div",
        { class: "app" },
        h("header", { class: "topbar" }, h("h1", {}, "AquaMark review"), h("span", { class: "folder-name", title: "The folder under review" }, this.host.folderName), h("span", { class: "spacer" }), e.nameButton, e.themeButton, leave),
        e.files,
        h(
          "main",
          { class: "work", "aria-labelledby": "doc-title" },
          h("div", { class: "doc-bar" }, e.title, e.state, h("span", { class: "spacer" }), e.tools, e.save, e.previewToggle),
          e.banner,
          h("div", { class: "panes" }, e.editorPane, e.previewPane),
        ),
        e.side,
        e.live,
      ),
    );
    this.setPreview(getPref("preview") !== "hidden");
    replace(e.editorPane, e.empty);

    this.name = await this.host.getName().catch(() => null);
    this.showName();

    document.addEventListener("keydown", (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && ev.key.toLowerCase() === "s") {
        ev.preventDefault();
        void this.save();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") void this.poll();
    });
    this.pollTimer = setInterval(() => void this.poll(), POLL_MS);
    await this.refreshTree();
  }

  stop(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
    this.rendered?.dispose();
    this.editor?.destroy();
  }

  // -------------------------------------------------------------------------
  // Messages
  // -------------------------------------------------------------------------

  /** Tell the person something, politely, through the live region. */
  say(message: string): void {
    this.els.live.textContent = "";
    this.els.live.textContent = message;
    this.els.state.textContent = message;
  }

  /** A failure in words. Never includes file content. */
  failure(err: unknown, what: string): void {
    const code = isStorageError(err) ? err.code : ((err as { code?: string })?.code ?? "error");
    const message = err instanceof Error ? err.message : String(err);
    this.showBanner(`${what} failed (${code}). ${message}`);
  }

  showBanner(message: string, ...actions: { label: string; run: () => void }[]): void {
    const b = this.els.banner;
    replace(
      b,
      h("p", {}, message),
      ...actions.map((a) => h("button", { type: "button", onclick: a.run }, a.label)),
      h("button", { type: "button", class: "banner-close", "aria-label": "Dismiss", onclick: () => this.hideBanner() }, "×"),
    );
    b.hidden = false;
  }

  hideBanner(): void {
    this.els.banner.hidden = true;
    replace(this.els.banner);
  }

  // -------------------------------------------------------------------------
  // Theme and name
  // -------------------------------------------------------------------------

  private theme(): Theme {
    return (document.documentElement.dataset.theme as Theme | undefined) ?? "system";
  }

  isDark(): boolean {
    const t = this.theme();
    if (t !== "system") return t === "dark";
    try {
      return globalThis.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
    } catch {
      return false;
    }
  }

  private applyTheme(theme: Theme): void {
    document.documentElement.dataset.theme = theme;
    this.els.themeButton.textContent = `Theme: ${theme}`;
    this.els.themeButton.setAttribute("aria-label", `Theme: ${theme}. Change theme`);
    this.editor?.setDark(this.isDark());
  }

  private showName(): void {
    this.els.nameButton.textContent = this.name ? `You: ${this.name}` : "Set your name";
    this.els.nameButton.setAttribute("aria-label", this.name ? `Your name is ${this.name}. Change it` : "Set your name");
  }

  /** Ask for the person's name and remember it. Returns it, or null when they cancel. */
  async askName(change = false): Promise<string | null> {
    if (this.name && !change) return this.name;
    const value = await prompt({
      title: change ? "Change your name" : "Your name",
      label: "Name written into the files",
      value: this.name ?? "",
      hint: "Your comments and decisions carry this name, exactly as you type it. Anyone can write any name into a file, so the app shows names as written, not as verified.",
      submit: "Use this name",
      validate: (v) => (v.trim().length > MAX_NAME ? `Use at most ${MAX_NAME} characters.` : null),
    });
    if (value === null) return this.name;
    this.name = value.trim();
    try {
      await this.host.setName(this.name);
    } catch {
      this.say("Your name is kept for this visit only: it could not be stored.");
    }
    this.showName();
    return this.name;
  }

  /** The name to write with, asking the first time. Null when the person declines. */
  async actorName(): Promise<string | null> {
    return this.name ?? (await this.askName());
  }

  // -------------------------------------------------------------------------
  // Documents
  // -------------------------------------------------------------------------

  async refreshTree(): Promise<void> {
    try {
      const tree = await documentTree(this.host.storage);
      replace(this.els.files, tree.children.length === 0 ? h("p", { class: "empty" }, "No Markdown documents in this folder.") : this.treeList(tree));
    } catch (err) {
      this.failure(err, "Listing the folder");
    }
  }

  private treeList(node: FolderNode): HTMLElement {
    const item = (n: TreeNode): HTMLElement => {
      if (n.kind === "folder") {
        return h("li", {}, h("details", { open: true }, h("summary", {}, n.name), this.treeList(n)));
      }
      const current = this.doc?.path === n.path;
      return h(
        "li",
        {},
        h("button", { type: "button", class: "doc-link", "data-path": n.path, "aria-current": current ? "page" : undefined, onclick: () => void this.openDocument(n.path) }, n.name.replace(/\.md$/i, "")),
      );
    };
    return h("ul", {}, ...node.children.map(item));
  }

  private markCurrent(): void {
    for (const b of this.els.files.querySelectorAll<HTMLButtonElement>("button.doc-link")) {
      if (b.dataset.path === this.doc?.path) b.setAttribute("aria-current", "page");
      else b.removeAttribute("aria-current");
    }
  }

  async openDocument(path: string): Promise<boolean> {
    if (this.dirty && this.doc && this.doc.path !== path) {
      const choice = await ask("Unsaved changes", `${this.doc.path} has changes that are not saved.`, [
        { value: "save", label: "Save them", primary: true },
        { value: "discard", label: "Discard them" },
        { value: "stay", label: "Stay here" },
      ]);
      if (choice === "save") {
        if (!(await this.save())) return false;
      } else if (choice !== "discard") {
        return false;
      }
    }
    let doc: OpenDocument;
    try {
      doc = await OpenDocument.open(this.host.storage, path);
    } catch (err) {
      this.failure(err, `Opening ${path}`);
      return false;
    }
    this.doc = doc;
    this.dirty = false;
    this.conflictShown = false;
    this.hideBanner();
    this.els.title.textContent = path;
    if (!this.editor) {
      this.els.empty.remove();
      this.editor = createEditor({
        parent: this.els.editorPane,
        text: doc.text,
        label: `Source of ${path}`,
        dark: this.isDark(),
        onChange: (u) => this.onEditorChange(u),
        onThreadSelected: (token) => this.onThreadSelected(token),
        status: (token) => this.threadStatus(token),
      });
    } else {
      this.editor.load(doc.text);
      this.editor.view.contentDOM.setAttribute("aria-label", `Source of ${path}`);
    }
    this.els.save.disabled = true;
    this.markCurrent();
    this.say(`Opened ${path}`);
    this.renderPreviewNow();
    await this.documentLoaded();
    return true;
  }

  /** Called after a document is opened or reloaded. Review features extend this. */
  protected async documentLoaded(): Promise<void> {}

  /** Called after the person's text was saved. */
  protected async afterSave(): Promise<void> {}

  /** Called when the cursor enters or leaves a thread. */
  protected onThreadSelected(_token: string | null): void {}

  /** A thread's status, for drawing. */
  protected threadStatus(_token: string): "open" | "resolved" | "accepted" | "rejected" | undefined {
    return undefined;
  }

  private onEditorChange(u: ViewUpdate): void {
    if (!u.docChanged || !this.doc || !this.editor) return;
    this.dirty = this.editor.text() !== this.doc.text;
    this.els.save.disabled = !this.dirty;
    this.els.state.textContent = this.dirty ? "Unsaved changes" : "Saved";
    this.schedulePreview();
  }

  isDirty(): boolean {
    return this.dirty;
  }

  private schedulePreview(): void {
    if (this.previewTimer) clearTimeout(this.previewTimer);
    this.previewTimer = setTimeout(() => this.renderPreviewNow(), 250);
  }

  renderPreviewNow(): void {
    if (!this.doc || !this.editor || this.els.previewPane.hidden) return;
    const old = this.rendered;
    const doc = this.doc;
    this.rendered = renderPreview(this.editor.text(), {
      path: doc.path,
      readImage: async (p) => (await this.host.storage.read(p))?.bytes ?? null,
      openDocument: (p) => void this.openDocument(p),
    });
    replace(this.els.previewPane, this.rendered.root);
    old?.dispose();
  }

  private setPreview(on: boolean): void {
    this.els.previewPane.hidden = !on;
    this.els.previewToggle.setAttribute("aria-pressed", on ? "true" : "false");
    this.els.previewToggle.textContent = on ? "Hide preview" : "Show preview";
    this.root.querySelector(".panes")?.classList.toggle("split", on);
    setPref("preview", on ? "split" : "hidden");
    if (on) this.renderPreviewNow();
  }

  /** Put new text in the editor after the file changed, keeping it clean. */
  showText(text: string): void {
    if (!this.editor || !this.doc) return;
    this.editor.setText(text);
    this.dirty = this.editor.text() !== this.doc.text;
    this.els.save.disabled = !this.dirty;
    this.renderPreviewNow();
  }

  // -------------------------------------------------------------------------
  // Saving (spec 8.5)
  // -------------------------------------------------------------------------

  /** Save the open document. True when it was written. */
  async save(): Promise<boolean> {
    if (!this.doc || !this.editor || this.busy) return false;
    if (!this.dirty) return true;
    if (!(await this.actorName())) {
      this.say("Not saved: a name is needed before the first write.");
      return false;
    }
    this.busy = true;
    try {
      const text = this.editor.text();
      const outcome = await this.doc.save(text);
      if (outcome.ok) {
        this.dirty = this.editor.text() !== this.doc.text;
        this.els.save.disabled = !this.dirty;
        this.say(`Saved ${this.doc.path}`);
        this.hideBanner();
        await this.afterSave();
        return true;
      }
      await this.conflict(outcome.reason);
      return false;
    } catch (err) {
      this.failure(err, "Saving");
      return false;
    } finally {
      this.busy = false;
    }
  }

  /**
   * The file changed (or went away) since it was loaded, and the person has
   * changes. Nothing was written. They choose: reload the file, or keep their
   * text as a copy and then reload.
   */
  async conflict(reason: "changed" | "missing"): Promise<void> {
    if (!this.doc || !this.editor) return;
    const path = this.doc.path;
    const choice = await ask(
      reason === "changed" ? "The document changed on disk" : "The document is gone",
      reason === "changed"
        ? `Another program changed ${path} after you opened it, so your changes were not saved. Reload it, or keep your text as a copy beside it and reload.`
        : `${path} no longer exists, so your changes were not saved. You can keep your text as a copy.`,
      [
        { value: "copy", label: "Keep mine as a copy", primary: true },
        ...(reason === "changed" ? [{ value: "reload" as const, label: "Reload and lose my changes" }] : []),
        { value: "cancel", label: "Decide later" },
      ],
    );
    if (choice === "copy") {
      try {
        const copy = await this.doc.keepCopy(this.editor.text());
        this.say(`Your text was kept as ${copy}, without its review markers.`);
        await this.refreshTree();
        if (reason === "changed") await this.reloadFromDisk();
      } catch (err) {
        this.failure(err, "Keeping a copy");
      }
    } else if (choice === "reload") {
      await this.reloadFromDisk();
    } else {
      this.showBanner(`${path} changed on disk; your changes are not saved.`, { label: "Resolve", run: () => void this.conflict(reason) });
    }
  }

  async reloadFromDisk(): Promise<void> {
    if (!this.doc || !this.editor) return;
    try {
      await this.doc.reload();
    } catch (err) {
      this.failure(err, "Reloading");
      return;
    }
    this.editor.load(this.doc.text);
    this.dirty = false;
    this.conflictShown = false;
    this.els.save.disabled = true;
    this.hideBanner();
    this.renderPreviewNow();
    this.say(`Reloaded ${this.doc.path}`);
    await this.documentLoaded();
  }

  // -------------------------------------------------------------------------
  // Changes made by other programs
  // -------------------------------------------------------------------------

  /** Check the open document, and whatever review features watch, for changes. */
  async poll(): Promise<void> {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    if (!this.doc || this.busy) return;
    try {
      if (await this.doc.changedOnDisk()) {
        if (!this.dirty) {
          await this.reloadFromDisk();
          this.say(`${this.doc.path} was changed by another program and has been reloaded.`);
        } else if (!this.conflictShown) {
          this.conflictShown = true;
          this.showBanner(`${this.doc.path} was changed by another program. Your changes are not saved yet.`, {
            label: "Choose what to do",
            run: () => void this.conflict("changed"),
          });
        }
        return;
      }
      await this.pollExtra();
    } catch {
      // A failed check is tried again at the next tick.
    }
  }

  /** Review features check their own files here. */
  protected async pollExtra(): Promise<void> {}
}

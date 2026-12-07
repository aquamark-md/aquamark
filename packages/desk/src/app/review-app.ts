// SPDX-License-Identifier: MIT
/**
 * The review features on top of the app shell: the Threads, Problems and
 * Recipe panels, and the Comment and Suggest commands. Every write goes
 * through core's review functions and the open document's version check;
 * nothing here knows which storage backend is in use.
 */
import { markers, recipes, type FileStore, type FoldedComment, type Recipe, type RecipeBlock, type review } from "@aquamark/core";
import type { RecipeStateData } from "../shared/recipe-state.js";
import { fileStore } from "../storage/file-store.js";
import { App } from "./app.js";
import { ask, prompt } from "./dialogs.js";
import { h, replace } from "./dom.js";
import { isWarning, problemWords, runCheck, type CheckResult } from "./problems.js";
import { outcomeWords, powersWords, reasonWords, scheduleWords, whenWords } from "./recipe-words.js";
import { actions, drawnStatus, loadThreads, refusalText, type ActionContext, type ThreadView, type ThreadsState } from "./review.js";

/** The command that starts the local app, for messages in the hosted app. */
export const LOCAL_COMMAND = "npx --yes @aquamark/desk";

type Tab = "threads" | "problems" | "recipe";
type Filter = "open" | "resolved" | "all";

const SHAPE_LABEL: Record<string, string> = {
  comment: "Comment",
  point: "Comment at a point",
  replace: "Suggested replacement",
  delete: "Suggested deletion",
  insert: "Suggested insertion",
};

const STATUS_LABEL: Record<string, string> = { open: "Open", resolved: "Resolved", accepted: "Accepted", rejected: "Rejected" };

export class ReviewApp extends App {
  private store: FileStore;
  private threadsState: ThreadsState | null = null;
  private threadsStamp = "";
  private selected: string | null = null;
  private filter: Filter = "open";
  private tab: Tab = "threads";
  private checkTimer: ReturnType<typeof setTimeout> | null = null;
  private checkRun = 0;
  private recipeState: RecipeStateData | null = null;
  private recipeError: string | null = null;

  readonly panels = {
    tabs: h("div", { class: "side-tabs", role: "tablist", "aria-label": "Review panels" }),
    threads: h("section", { class: "panel", id: "panel-threads", role: "tabpanel", "aria-labelledby": "tab-threads" }),
    problems: h("section", { class: "panel", id: "panel-problems", role: "tabpanel", "aria-labelledby": "tab-problems", hidden: true }),
    recipe: h("section", { class: "panel", id: "panel-recipe", role: "tabpanel", "aria-labelledby": "tab-recipe", hidden: true }),
    commentButton: h("button", { type: "button", disabled: true, title: "Comment on the selection (Ctrl+Alt+M)" }, "Comment"),
    suggestButton: h("button", { type: "button", disabled: true, title: "Suggest a change to the selection" }, "Suggest"),
  };

  private tabButtons: Record<Tab, HTMLButtonElement> = {
    threads: h("button", { type: "button", role: "tab", id: "tab-threads", "aria-controls": "panel-threads" }, "Threads"),
    problems: h("button", { type: "button", role: "tab", id: "tab-problems", "aria-controls": "panel-problems" }, "Problems"),
    recipe: h("button", { type: "button", role: "tab", id: "tab-recipe", "aria-controls": "panel-recipe" }, "Recipe"),
  };

  constructor(...args: ConstructorParameters<typeof App>) {
    super(...args);
    this.store = fileStore(this.host.storage);
  }

  override async start(): Promise<void> {
    await super.start();
    const p = this.panels;
    const order: Tab[] = ["threads", "problems", "recipe"];
    for (const t of order) {
      const b = this.tabButtons[t];
      b.addEventListener("click", () => this.showTab(t));
      b.addEventListener("keydown", (e) => {
        const i = order.indexOf(t);
        const next = e.key === "ArrowRight" ? order[(i + 1) % 3] : e.key === "ArrowLeft" ? order[(i + 2) % 3] : e.key === "Home" ? order[0] : e.key === "End" ? order[2] : null;
        if (!next) return;
        e.preventDefault();
        this.showTab(next);
        this.tabButtons[next].focus();
      });
    }
    replace(p.tabs, ...order.map((t) => this.tabButtons[t]));
    replace(this.els.side, p.tabs, p.threads, p.problems, p.recipe);
    this.showTab("threads");
    replace(this.els.tools, p.commentButton, p.suggestButton);
    p.commentButton.addEventListener("click", () => void this.comment());
    p.suggestButton.addEventListener("click", () => void this.suggest());
    document.addEventListener("keydown", (ev) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.altKey && ev.key.toLowerCase() === "m" && this.doc) {
        ev.preventDefault();
        void this.comment();
      }
    });
    this.renderThreads();
    this.renderProblems(null);
    this.renderRecipe();
  }

  private showTab(tab: Tab): void {
    this.tab = tab;
    for (const t of Object.keys(this.tabButtons) as Tab[]) {
      const on = t === tab;
      this.tabButtons[t].setAttribute("aria-selected", on ? "true" : "false");
      this.tabButtons[t].tabIndex = on ? 0 : -1;
      this.panels[t].hidden = !on;
    }
    if (tab === "recipe") void this.refreshRecipe();
  }

  // -------------------------------------------------------------------------
  // Hooks from the shell
  // -------------------------------------------------------------------------

  protected override async documentLoaded(): Promise<void> {
    this.panels.commentButton.disabled = false;
    this.panels.suggestButton.disabled = false;
    this.selected = null;
    await this.refreshThreads();
    this.scheduleCheck(0);
    this.recipeState = null;
    this.renderRecipe();
    if (this.tab === "recipe") await this.refreshRecipe();
  }

  protected override async afterSave(): Promise<void> {
    await this.refreshThreads();
    this.scheduleCheck();
    if (this.tab === "recipe") await this.refreshRecipe();
    else this.renderRecipe();
  }

  protected override onThreadSelected(token: string | null): void {
    this.selected = token;
    for (const card of this.panels.threads.querySelectorAll<HTMLElement>("article.thread")) {
      const on = card.dataset.token === token;
      card.classList.toggle("selected", on);
      if (on) {
        card.setAttribute("aria-current", "true");
        if (token && this.tab === "threads") card.scrollIntoView?.({ block: "nearest" });
      } else {
        card.removeAttribute("aria-current");
      }
    }
  }

  protected override threadStatus(token: string): "open" | "resolved" | "accepted" | "rejected" | undefined {
    const v = this.threadsState?.threads.find((t) => t.token === token);
    return v ? drawnStatus(v) : undefined;
  }

  protected override async pollExtra(): Promise<void> {
    if (!this.doc) return;
    const stamp = await this.sidecarStamp();
    if (stamp !== this.threadsStamp) await this.refreshThreads();
  }

  // -------------------------------------------------------------------------
  // Threads
  // -------------------------------------------------------------------------

  /** A cheap summary of what the threads come from, to notice changes made by other programs. */
  private async sidecarStamp(): Promise<string> {
    const doc = this.doc;
    if (!doc) return "";
    const s = this.threadsState?.sidecar;
    if (s) {
      const st = await this.host.storage.stat(s.commentsPath).catch(() => null);
      const dir = s.commentsPath.slice(0, s.commentsPath.lastIndexOf("/"));
      const names = (await this.host.storage.list(dir).catch(() => null))?.map((e) => e.name).join("|") ?? "";
      return `${s.dir}:${st && st.kind === "file" ? st.version : "-"}:${names}`;
    }
    const slash = doc.path.lastIndexOf("/");
    const mica = `${slash < 0 ? "" : doc.path.slice(0, slash + 1)}.mica`;
    return `none:${(await this.host.storage.list(mica).catch(() => null))?.map((e) => e.name).join("|") ?? ""}`;
  }

  async refreshThreads(): Promise<void> {
    const doc = this.doc;
    if (!doc) return;
    try {
      const state = await loadThreads(this.store, doc.path, doc.text);
      if (this.doc !== doc) return;
      this.threadsState = state;
      this.threadsStamp = await this.sidecarStamp();
    } catch (err) {
      this.threadsState = null;
      this.failure(err, "Reading the comments");
    }
    this.renderThreads();
    this.editor?.refreshStatus();
  }

  private renderThreads(): void {
    const panel = this.panels.threads;
    const state = this.threadsState;
    const all = state?.threads ?? [];
    const open = all.filter((t) => t.status === "open").length;
    this.tabButtons.threads.textContent = open > 0 ? `Threads (${open} open)` : "Threads";
    if (!this.doc) {
      replace(panel, h("h2", { class: "panel-title" }, "Threads"), h("p", { class: "empty" }, "Open a document to see its threads."));
      return;
    }
    const select = h(
      "select",
      {
        id: "thread-filter",
        onchange: (e: Event) => {
          this.filter = (e.target as HTMLSelectElement).value as Filter;
          this.renderThreads();
          (this.panels.threads.querySelector("#thread-filter") as HTMLElement | null)?.focus();
        },
      },
      h("option", { value: "open" }, `Open (${open})`),
      h("option", { value: "resolved" }, `Resolved (${all.length - open})`),
      h("option", { value: "all" }, `All (${all.length})`),
    );
    select.value = this.filter;
    const notices: HTMLElement[] = [];
    if (state?.ambiguous) {
      notices.push(
        h("p", { class: "notice warn" }, "More than one comments folder claims this document. The app shows no threads from them and writes none until a person keeps only one. The Problems panel names them."),
      );
    }
    if (state && state.missing > 0) {
      notices.push(
        h(
          "div",
          { class: "notice" },
          h(
            "p",
            {},
            `A sync left ${state.copies.length === 1 ? "a conflict copy" : `${state.copies.length} conflict copies`} of this document's comments file, holding ${state.missing === 1 ? "one line" : `${state.missing} lines`} the file does not. They are shown here already.`,
          ),
          h("button", { type: "button", onclick: () => void this.mergeCopies() }, "Merge them into the comments file"),
        ),
      );
    }
    if (state && (state.skipped > 0 || state.unknown > 0)) {
      const parts: string[] = [];
      if (state.skipped > 0) parts.push(`${state.skipped === 1 ? "One line" : `${state.skipped} lines`} of the comments file cannot be read and ${state.skipped === 1 ? "is" : "are"} skipped.`);
      if (state.unknown > 0) parts.push(`${state.unknown === 1 ? "One line is" : `${state.unknown} lines are`} of a kind this app does not know.`);
      parts.push("The app leaves them in the file exactly as they are.");
      notices.push(h("p", { class: "notice" }, parts.join(" ")));
    }
    const shown = all.filter((t) => this.filter === "all" || t.status === this.filter);
    const list = shown.length === 0 ? h("p", { class: "empty" }, all.length === 0 ? "No threads yet. Select text and choose Comment or Suggest." : `No ${this.filter} threads.`) : h("div", { class: "thread-list" }, ...shown.map((t) => this.threadCard(t)));
    replace(
      panel,
      h("div", { class: "panel-head" }, h("h2", { class: "panel-title" }, "Threads"), h("label", { for: "thread-filter" }, "Show"), select),
      ...notices,
      list,
      h("p", { class: "panel-note" }, "Names are shown as they are written in the files. Anyone can write any name, so they are not verified."),
    );
    this.onThreadSelected(this.selected);
  }

  private threadCard(v: ThreadView): HTMLElement {
    const id = `thread-${v.token}`;
    const status = drawnStatus(v);
    const kind = v.shape ? (SHAPE_LABEL[v.shape] ?? "Thread") : "Thread";
    const what: HTMLElement[] = [];
    if (v.suggestion && v.present) {
      const del = markers.strip(v.suggestion.deleted);
      const ins = markers.strip(v.suggestion.inserted);
      if (v.suggestion.kind === "replace") what.push(h("p", { class: "proposal" }, "Replace ", h("del", {}, del), " with ", h("ins", {}, ins)));
      else if (v.suggestion.kind === "delete") what.push(h("p", { class: "proposal" }, "Delete ", h("del", {}, del)));
      else what.push(h("p", { class: "proposal" }, "Insert ", h("ins", {}, ins)));
    } else if (v.quote) {
      what.push(h("blockquote", { class: "quote" }, v.quote));
    }
    if (!v.present) {
      what.push(h("p", { class: "detached-note" }, v.heading ? `Its place in the text is gone. It was under the heading “${v.heading}”.` : "Its place in the text is gone."));
    }
    const claims = v.claims.map((c) => h("p", { class: "claim" }, `${actorWords(c.actor)} is working on this until ${whenWords(c.until)}.`));
    const comments = v.comments.map((c) => this.commentItem(c));
    const ambiguous = this.threadsState?.ambiguous === true;
    const buttons: HTMLElement[] = [];
    if (v.present) buttons.push(h("button", { type: "button", onclick: () => this.showInText(v.token) }, "Show in text"));
    if (!ambiguous) {
      buttons.push(h("button", { type: "button", onclick: () => void this.reply(v.token) }, "Reply"));
      if (v.suggestion && v.present && !v.decision) {
        buttons.push(h("button", { type: "button", class: "primary", onclick: () => void this.decide(v.token, "accept") }, "Accept"));
        buttons.push(h("button", { type: "button", onclick: () => void this.decide(v.token, "reject") }, "Reject"));
      }
      if (v.status === "open") buttons.push(h("button", { type: "button", onclick: () => void this.setStatus(v.token, "resolve") }, "Resolve"));
      else buttons.push(h("button", { type: "button", onclick: () => void this.setStatus(v.token, "reopen") }, "Reopen"));
    }
    const decided = v.decision ? h("p", { class: "decision" }, `${v.decision.kind === "accept" ? "Accepted" : "Rejected"} by ${actorWords(v.decision.actor)}, ${whenWords(v.decision.ts)}.`) : null;
    return h(
      "article",
      { class: `thread status-${status}`, "data-token": v.token, "aria-labelledby": `${id}-h` },
      h("h3", { id: `${id}-h`, class: "thread-head" }, h("span", {}, kind), h("span", { class: `badge badge-${status}` }, STATUS_LABEL[status] ?? status), v.present ? null : h("span", { class: "badge" }, "Not in the text")),
      ...what,
      decided,
      ...claims,
      comments.length ? h("ol", { class: "comments" }, ...comments) : null,
      h("div", { class: "thread-actions" }, ...buttons),
    );
  }

  private commentItem(c: FoldedComment): HTMLElement {
    return h(
      "li",
      { class: "comment" },
      h("p", { class: "comment-meta" }, h("span", { class: "who" }, actorWords(c.actor)), " ", h("time", { datetime: c.ts, title: c.ts }, whenWords(c.ts)), c.editedTs ? h("span", { class: "edited" }, " (edited)") : null),
      h("p", { class: "comment-body" }, c.body),
    );
  }

  private showInText(token: string): void {
    if (!this.editor) return;
    const seg = markers.scan(this.editor.text()).segments.find((s) => s.token === token);
    if (!seg) {
      this.say("That thread's place is not in the text as it is now.");
      return;
    }
    this.editor.select(seg.innerStart, seg.innerEnd);
    this.editor.view.focus();
  }

  // -------------------------------------------------------------------------
  // Writing
  // -------------------------------------------------------------------------

  /**
   * Run one review action: save the person's text first, ask for their name
   * the first time, offer to merge conflict copies, then write through core.
   */
  private async act(done: string, run: (ctx: ActionContext) => Promise<review.WriteResult>): Promise<boolean> {
    if (!this.doc || !this.editor || this.busy) return false;
    if (this.threadsState?.ambiguous) {
      this.showBanner(refusalText({ code: "ambiguous_sidecar" }));
      return false;
    }
    if (this.isDirty() && !(await this.save())) return false;
    const name = await this.actorName();
    if (!name) {
      this.say("Nothing was written: a name is needed first.");
      return false;
    }
    if (this.threadsState && this.threadsState.missing > 0) {
      const choice = await ask(
        "Merge the conflict copies first?",
        "This document's comments file has conflict copies with lines it does not hold. Writing merges them into the file first, as the command does. Nothing in the copies is changed.",
        [
          { value: "merge", label: "Merge and continue", primary: true },
          { value: "cancel", label: "Cancel" },
        ],
      );
      if (choice !== "merge") return false;
    }
    const doc = this.doc;
    this.busy = true;
    try {
      const result = await run({ store: this.store, doc, actor: { name } });
      if (result.documentChanged) this.showText(doc.text);
      this.selected = result.thread;
      this.say(done);
      this.hideBanner();
      return true;
    } catch (err) {
      const code = (err as { code?: string } | null)?.code;
      if (code === "stale_document") {
        this.showBanner(refusalText(err), { label: "Reload", run: () => void this.reloadFromDisk() });
      } else {
        this.showBanner(refusalText(err));
      }
      return false;
    } finally {
      this.busy = false;
      await this.refreshThreads();
      this.scheduleCheck();
    }
  }

  async comment(): Promise<boolean> {
    if (!this.editor || !this.doc) return false;
    const range = this.editor.selection();
    const planned = this.planned();
    const body = await prompt({
      title: range.start === range.end ? "Comment at the cursor" : "Comment on the selection",
      label: "Your comment",
      multiline: true,
      submit: "Comment",
      hint: "Ctrl+Enter to send. Your name is written with it.",
    });
    if (body === null || !this.stillPlanned(planned)) return false;
    return this.act("Comment added.", (ctx) => actions.comment(ctx, range, body));
  }

  async suggest(): Promise<boolean> {
    if (!this.editor || !this.doc) return false;
    const range = this.editor.selection();
    const planned = this.planned();
    const selected = markers.strip(this.editor.text().slice(range.start, range.end));
    const insertion = range.start === range.end;
    const replacement = await prompt({
      title: insertion ? "Suggest an insertion" : "Suggest a change",
      label: insertion ? "Text to insert at the cursor" : "Replace the selected text with",
      value: selected,
      multiline: true,
      allowEmpty: !insertion,
      submit: "Suggest",
      hint: insertion ? "Select text first to suggest replacing or deleting it." : "Leave it empty to suggest deleting the selected text.",
      validate: (v) => (!insertion && v === selected ? "That is the same as the selected text." : null),
    });
    if (replacement === null || !this.stillPlanned(planned)) return false;
    const label = insertion ? "Insertion suggested." : replacement === "" ? "Deletion suggested." : "Replacement suggested.";
    return this.act(label, (ctx) => actions.suggest(ctx, range, replacement));
  }

  /** What a selection was taken from: the document and the editor's text. */
  private planned(): { doc: unknown; text: string } {
    return { doc: this.doc, text: this.editor?.text() ?? "" };
  }

  /** False, and says so, when the text changed while the person was writing, so the selection no longer means the same place. */
  private stillPlanned(p: { doc: unknown; text: string }): boolean {
    if (this.doc === p.doc && this.editor?.text() === p.text) return true;
    this.showBanner("The document changed while you were writing, so nothing was written. Select the text again and retry.");
    return false;
  }

  async reply(token: string): Promise<boolean> {
    const body = await prompt({ title: "Reply", label: "Your reply", multiline: true, submit: "Reply", hint: "Ctrl+Enter to send." });
    if (body === null) return false;
    return this.act("Reply added.", (ctx) => actions.reply(ctx, token, body));
  }

  async setStatus(token: string, to: "resolve" | "reopen"): Promise<boolean> {
    return this.act(to === "resolve" ? "Thread resolved." : "Thread reopened.", (ctx) => actions[to](ctx, token));
  }

  async decide(token: string, kind: "accept" | "reject"): Promise<boolean> {
    return this.act(kind === "accept" ? "Suggestion accepted." : "Suggestion rejected.", (ctx) => actions[kind](ctx, token));
  }

  private async mergeCopies(): Promise<void> {
    const s = this.threadsState?.sidecar;
    if (!s || this.busy) return;
    if (!(await this.actorName())) return;
    this.busy = true;
    try {
      const n = await actions.mergeCopies(this.store, s);
      this.say(n === 1 ? "One line was merged into the comments file." : `${n} lines were merged into the comments file.`);
    } catch (err) {
      this.showBanner(refusalText(err));
    } finally {
      this.busy = false;
      await this.refreshThreads();
    }
  }

  // -------------------------------------------------------------------------
  // Problems
  // -------------------------------------------------------------------------

  private scheduleCheck(delay = 400): void {
    if (this.checkTimer) clearTimeout(this.checkTimer);
    this.checkTimer = setTimeout(() => void this.check(), delay);
  }

  /** Check the open document (and its folder's sidecars), or the whole folder. */
  async check(whole = false): Promise<CheckResult | null> {
    const doc = this.doc;
    if (!doc && !whole) return null;
    const run = ++this.checkRun;
    try {
      const result = await runCheck(this.store, whole || !doc ? [""] : [doc.path]);
      if (run === this.checkRun) this.renderProblems(result, whole);
      return result;
    } catch (err) {
      if (run === this.checkRun) {
        replace(this.panels.problems, h("h2", { class: "panel-title" }, "Problems"), h("p", { class: "notice warn" }, `The check could not finish (${(err as { code?: string })?.code ?? "error"}).`));
      }
      return null;
    }
  }

  private renderProblems(result: CheckResult | null, whole = false): void {
    const panel = this.panels.problems;
    const head = h(
      "div",
      { class: "panel-head" },
      h("h2", { class: "panel-title" }, "Problems"),
      h("button", { type: "button", onclick: () => void this.check(true) }, "Check the whole folder"),
    );
    if (!result) {
      this.tabButtons.problems.textContent = "Problems";
      replace(panel, head, h("p", { class: "empty" }, "Open a document to check it."));
      return;
    }
    const findings = [...result.problems, ...result.warnings];
    const count = findings.length;
    this.tabButtons.problems.textContent = count > 0 ? `Problems (${count})` : "Problems";
    const scope = whole ? `the whole folder (${result.documents} documents)` : "this document and the comments beside it";
    const items = findings.map((p) => {
      const where = p.line ? `${p.file}, line ${p.line}` : p.file;
      const isDoc = /\.md$/i.test(p.file);
      const go = isDoc
        ? h("button", { type: "button", class: "link-button", onclick: () => void this.goTo(p.file, p.line ?? null) }, where)
        : h("span", { class: "file" }, where);
      return h("li", { class: isWarning(p) ? "finding warning" : "finding" }, go, h("span", { class: "finding-text" }, problemWords(p)), isWarning(p) ? h("span", { class: "badge" }, "Warning") : null);
    });
    replace(
      panel,
      head,
      h("p", { class: "panel-note" }, `Checked ${scope}, as the command's check does.`),
      count === 0 ? h("p", { class: "empty" }, "No problems found.") : h("ul", { class: "findings" }, ...items),
    );
  }

  private async goTo(file: string, line: number | null): Promise<void> {
    if (this.doc?.path !== file && !(await this.openDocument(file))) return;
    if (!this.editor || line === null) return;
    const text = this.editor.text();
    let at = 0;
    for (let n = 1; n < line; n++) {
      const i = text.indexOf("\n", at);
      if (i < 0) break;
      at = i + 1;
    }
    this.editor.select(at, at);
    this.editor.view.focus();
  }

  // -------------------------------------------------------------------------
  // Recipe
  // -------------------------------------------------------------------------

  private async refreshRecipe(): Promise<void> {
    const doc = this.doc;
    const host = this.host.recipes;
    if (!doc || !host) {
      this.renderRecipe();
      return;
    }
    if (!recipes.findRecipe(doc.text)) {
      this.recipeState = null;
      this.renderRecipe();
      return;
    }
    try {
      const state = await host.state(doc.path);
      if (this.doc !== doc) return;
      this.recipeState = state;
      this.recipeError = null;
    } catch {
      this.recipeError = "The approval records could not be read.";
    }
    this.renderRecipe();
  }

  private renderRecipe(): void {
    const panel = this.panels.recipe;
    const title = h("h2", { class: "panel-title" }, "Recipe");
    const never = h("p", { class: "panel-note" }, "The app never runs a recipe. A runner on your computer does, once the recipe is approved there.");
    if (!this.doc) {
      replace(panel, title, h("p", { class: "empty" }, "Open a document to see its recipe."), never);
      return;
    }
    const blocks = recipes.findRecipeBlocks(this.doc.text);
    if (blocks.length === 0) {
      this.tabButtons.recipe.textContent = "Recipe";
      replace(panel, title, h("p", { class: "empty" }, "This document has no recipe block."), never);
      return;
    }
    this.tabButtons.recipe.textContent = "Recipe (1)";
    const first = blocks[0] as RecipeBlock;
    const parsed = recipes.parseRecipe(first);
    const lineOf = (b: RecipeBlock): number => this.doc!.text.slice(0, b.start).split("\n").length;
    const parts: (HTMLElement | null)[] = [title];
    if (!parsed.ok) {
      parts.push(h("p", { class: "notice warn" }, `The recipe block at line ${lineOf(first)} does not follow the format: ${reasonWords(parsed.reason)}. It cannot be approved or run until that is fixed.`));
    } else {
      parts.push(...this.recipeDetails(parsed.recipe, lineOf(first)));
    }
    if (blocks.length > 1) {
      parts.push(h("p", { class: "panel-note" }, `Only the first recipe block counts. The other ${blocks.length - 1 === 1 ? "one is" : `${blocks.length - 1} are`} plain code.`));
    }
    parts.push(never);
    replace(panel, ...parts);
  }

  private recipeDetails(r: Recipe, line: number): HTMLElement[] {
    const out: HTMLElement[] = [
      h("p", { class: "recipe-when" }, scheduleWords(r)),
      h("ul", { class: "recipe-powers" }, ...powersWords(r).map((s) => h("li", {}, s))),
      h("details", { class: "recipe-instructions" }, h("summary", {}, `Instructions (line ${line})`), h("p", { class: "comment-body" }, r.instructions)),
    ];
    if (!this.host.recipes) {
      out.push(
        h(
          "div",
          { class: "notice" },
          h("p", {}, "Here the recipe is shown read-only, and whether it is approved is not known. An approval has to be kept outside this folder, where a runner on your computer can trust it; a browser has nowhere outside the folder to keep one."),
          h("p", {}, "To approve it, open this folder with the local app: ", h("code", {}, LOCAL_COMMAND)),
        ),
      );
      return out;
    }
    if (this.recipeError) {
      out.push(h("p", { class: "notice warn" }, this.recipeError));
      return out;
    }
    const s = this.recipeState;
    if (!s) {
      out.push(h("p", { class: "empty" }, "Reading the approval records…"));
      return out;
    }
    const status = s.info.status;
    const words =
      status === "approved"
        ? "Approved on this computer."
        : status === "changed"
          ? "Changed since it was approved. It will not run until it is approved again."
          : status === "invalid"
            ? `Not valid: ${reasonWords(s.info.reason)}.`
            : "Not approved. It will not run until it is approved.";
    out.push(h("p", { class: `recipe-status status-${status}` }, words));
    if (s.due && status === "approved") {
      if (s.due.due && s.due.for) out.push(h("p", {}, `Due now, for ${whenWords(s.due.for)}.`));
      if (s.due.next) out.push(h("p", {}, `Next due: ${whenWords(s.due.next)}.`));
    }
    out.push(h("p", {}, s.last ? `Last run: ${whenWords(s.last.start)}; ${outcomeWords(s.last.outcome, s.last.reason, s.last.violation)}.` : "It has not run yet."));
    if (this.isDirty()) {
      out.push(h("p", { class: "panel-note" }, "Save the document to see the recipe as it is on disk."));
    } else if (status === "not_approved" || status === "changed") {
      out.push(h("button", { type: "button", class: "primary", onclick: () => void this.approveRecipe() }, "Approve this recipe"));
    }
    return out;
  }

  async approveRecipe(): Promise<boolean> {
    const doc = this.doc;
    const host = this.host.recipes;
    if (!doc || !host || this.busy) return false;
    if (this.isDirty()) {
      this.say("Save the document first: the approval is for the recipe as it is on disk.");
      return false;
    }
    const choice = await ask(
      "Approve this recipe?",
      "Once approved, a runner on this computer may run it on its schedule with the powers listed, until the block changes. The approval is kept in the command's settings folder, not in the document.",
      [
        { value: "approve", label: "Approve", primary: true },
        { value: "cancel", label: "Cancel" },
      ],
    );
    if (choice !== "approve") return false;
    const name = await this.actorName();
    if (!name) return false;
    this.busy = true;
    try {
      this.recipeState = await host.approve(doc.path, name);
      this.recipeError = null;
      this.say("Recipe approved.");
      return true;
    } catch {
      this.showBanner("The recipe could not be approved. Save the document and try again.");
      return false;
    } finally {
      this.busy = false;
      this.renderRecipe();
    }
  }
}

/** A line's actor as written: the name, and the agent when one is named. */
export function actorWords(actor: { name?: unknown; via?: unknown }): string {
  const name = typeof actor.name === "string" && actor.name !== "" ? actor.name : "(no name)";
  return typeof actor.via === "string" && actor.via !== "" ? `${name} (via ${actor.via})` : name;
}

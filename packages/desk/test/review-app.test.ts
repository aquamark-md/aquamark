// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { markers } from "@aquamark/core";
import { afterEach, describe, expect, it } from "vitest";
import type { Host } from "../src/app/host.js";
import { ReviewApp } from "../src/app/review-app.js";
import type { RecipeHost, RecipeStateData } from "../src/shared/recipe-state.js";
import { fileStore } from "../src/storage/file-store.js";
import { handleStorage } from "../src/storage/handle.js";
import { fakeRoot, seedFake } from "./fake-handles.js";

const LAUNCH = "# Launch\n\nThe launch moves to the second week of May.\n\nSee [the budget](Budget.md).\n";
const RECIPE = "# Weekly\n\n```mica-recipe\nevery: fri\nby: 16:00\nchanges: suggest\n---\nSummarise what changed this week.\n```\n";

// The editor measures text after drawing; jsdom has no layout, so ranges report none.
const empty = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
Range.prototype.getClientRects ??= empty;
Range.prototype.getBoundingClientRect ??= () => new DOMRect();

let app: ReviewApp | null = null;

afterEach(() => {
  app?.stop();
  app = null;
  document.body.replaceChildren();
});

async function start(extra: Partial<Host> = {}) {
  const root = fakeRoot();
  await seedFake(root, "Launch.md", LAUNCH);
  await seedFake(root, "Weekly.md", RECIPE);
  const storage = handleStorage(root);
  const el = document.createElement("div");
  document.body.append(el);
  app = new ReviewApp({ mode: "hosted", storage, folderName: "folder", getName: async () => "Ines Okafor", setName: async () => {}, ...extra }, el);
  await app.start();
  return { app, storage, store: fileStore(storage), el };
}

/** Answer the open text dialog. */
function fill(value: string): void {
  const dialog = document.querySelector("dialog");
  if (!dialog) throw new Error("no dialog open");
  const field = dialog.querySelector("textarea, input") as HTMLTextAreaElement;
  field.value = value;
  (dialog.querySelector("form") as HTMLFormElement).requestSubmit();
}

/** Press a button of the open dialog. */
function press(label: string): void {
  const button = [...document.querySelectorAll("dialog button")].find((b) => b.textContent === label) as HTMLButtonElement | undefined;
  if (!button) throw new Error(`no ${label} button`);
  button.click();
}

function button(scope: ParentNode, label: string): HTMLButtonElement {
  const b = [...scope.querySelectorAll("button")].find((x) => x.textContent === label);
  if (!b) throw new Error(`no ${label} button`);
  return b as HTMLButtonElement;
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("the review panels", () => {
  it("lay out three labelled tabs that keyboard users can move between", async () => {
    const { el } = await start();
    const tabs = [...el.querySelectorAll('[role="tab"]')] as HTMLButtonElement[];
    expect(tabs.map((t) => t.textContent)).toEqual(["Threads", "Problems", "Recipe"]);
    expect(tabs.map((t) => t.getAttribute("aria-selected"))).toEqual(["true", "false", "false"]);
    tabs[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(tabs[1]!.getAttribute("aria-selected")).toBe("true");
    expect((el.querySelector("#panel-problems") as HTMLElement).hidden).toBe(false);
    expect((el.querySelector("#panel-threads") as HTMLElement).hidden).toBe(true);
  });

  it("comments on the selection, replies and resolves, from the panel", async () => {
    const { app, el, store } = await start();
    await app.openDocument("Launch.md");
    const at = LAUNCH.indexOf("second week");
    app.editor!.select(at, at + "second week".length);
    const done = app.comment();
    fill("Is this final?");
    expect(await done).toBe(true);
    expect(markers.strip(app.editor!.text())).toBe(LAUNCH);
    expect(app.editor!.text()).not.toBe(LAUNCH);
    expect(app.isDirty()).toBe(false);
    expect(await store.readText("Launch.md")).toBe(app.editor!.text());
    const card = el.querySelector("article.thread") as HTMLElement;
    expect(card.querySelector(".comment-body")?.textContent).toBe("Is this final?");
    expect(card.querySelector(".who")?.textContent).toBe("Ines Okafor");
    expect(card.querySelector("blockquote")?.textContent).toBe("second week");

    const replied = app.reply(card.dataset.token!);
    fill("Yes.");
    expect(await replied).toBe(true);
    const card2 = el.querySelector("article.thread") as HTMLElement;
    expect([...card2.querySelectorAll(".comment-body")].map((b) => b.textContent)).toEqual(["Is this final?", "Yes."]);

    button(card2, "Resolve").click();
    await expect.poll(() => el.querySelector("article.thread")).toBeNull();
    expect(el.querySelector("#panel-threads .empty")?.textContent).toBe("No open threads.");
  });

  it("suggests a replacement and accepts it", async () => {
    const { app, el, store } = await start();
    await app.openDocument("Launch.md");
    const at = LAUNCH.indexOf("second");
    app.editor!.select(at, at + "second".length);
    const done = app.suggest();
    fill("third");
    expect(await done).toBe(true);
    const card = el.querySelector("article.thread") as HTMLElement;
    expect(card.querySelector(".proposal")?.textContent).toBe("Replace second with third");
    button(card, "Accept").click();
    await expect.poll(async () => store.readText("Launch.md")).toBe(LAUNCH.replace("second", "third"));
  });

  it("saves the person's edits before an action, so nothing they typed is lost", async () => {
    const { app, store } = await start();
    await app.openDocument("Launch.md");
    app.editor!.setText(`${LAUNCH}Owner: Ines.\n`);
    // setText keeps the editor clean for loads; mark it as a person's edit.
    app.editor!.view.dispatch({ changes: { from: app.editor!.view.state.doc.length, insert: "More.\n" } });
    expect(app.isDirty()).toBe(true);
    const at = LAUNCH.indexOf("May");
    app.editor!.select(at, at + 3);
    const done = app.comment();
    fill("Firm?");
    expect(await done).toBe(true);
    const disk = (await store.readText("Launch.md")) ?? "";
    expect(markers.strip(disk)).toBe(`${LAUNCH}Owner: Ines.\nMore.\n`);
  });

  it("refuses an action when the file changed underneath, and offers a reload", async () => {
    const { app, el, store } = await start();
    await app.openDocument("Launch.md");
    await store.writeText("Launch.md", `${LAUNCH}Theirs.\n`);
    app.editor!.select(0, 3);
    const done = app.comment();
    fill("Hm");
    expect(await done).toBe(false);
    expect(await store.readText("Launch.md")).toBe(`${LAUNCH}Theirs.\n`);
    const banner = el.querySelector(".banner") as HTMLElement;
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toContain("nothing was written");
    button(banner, "Reload").click();
    await expect.poll(() => app.editor!.text()).toBe(`${LAUNCH}Theirs.\n`);
  });

  it("shows what check reports for the open document", async () => {
    const { app, el } = await start();
    await app.openDocument("Launch.md");
    expect((await app.check())?.problems.map((p) => p.code)).toEqual(["broken_link"]);
    const items = () => [...el.querySelectorAll("#panel-problems li.finding")].map((i) => i.textContent);
    await expect.poll(items).toEqual(["Launch.md, line 5A link leads to a file that is not there."]);
    expect(el.querySelector("#tab-problems")?.textContent).toBe("Problems (1)");
  });

  it("shows a recipe read-only in the hosted app, and says why", async () => {
    const { app, el } = await start();
    await app.openDocument("Weekly.md");
    (el.querySelector("#tab-recipe") as HTMLButtonElement).click();
    const panel = el.querySelector("#panel-recipe") as HTMLElement;
    expect(panel.querySelector(".recipe-when")?.textContent).toBe("Every Friday, at 16:00 (UTC).");
    expect(panel.textContent).toContain("a browser has nowhere outside the folder to keep one");
    expect(panel.textContent).toContain("npx --yes @aquamark/desk");
    expect(panel.textContent).toContain("The app never runs a recipe.");
    expect([...panel.querySelectorAll("button")].map((b) => b.textContent)).toEqual([]);
  });

  it("approves a recipe through the local server's records, asking first", async () => {
    let approved = false;
    const calls: string[] = [];
    const state = (): RecipeStateData => ({
      info: { status: approved ? "approved" : "not_approved", line: 3, hash: "h", reason: null },
      due: approved ? { due: false, for: null, next: "2026-12-11T16:00:00Z", lastRun: null, approved: "2026-12-07T10:00:00Z", reason: null } : null,
      last: null,
    });
    const recipes: RecipeHost = {
      state: async (p) => (calls.push(`state ${p}`), state()),
      approve: async (p, name) => {
        calls.push(`approve ${p} ${name}`);
        approved = true;
        return state();
      },
    };
    const { app, el } = await start({ mode: "local", recipes });
    await app.openDocument("Weekly.md");
    (el.querySelector("#tab-recipe") as HTMLButtonElement).click();
    const panel = el.querySelector("#panel-recipe") as HTMLElement;
    await expect.poll(() => panel.querySelector(".recipe-status")?.textContent).toBe("Not approved. It will not run until it is approved.");
    expect(panel.textContent).toContain("It has not run yet.");
    button(panel, "Approve this recipe").click();
    await settle();
    press("Approve");
    await expect.poll(() => panel.querySelector(".recipe-status")?.textContent).toBe("Approved on this computer.");
    expect(panel.textContent).toContain("Next due:");
    expect(calls).toContain("approve Weekly.md Ines Okafor");
  });
});

// SPDX-License-Identifier: MIT
/**
 * LOCAL mode in a real browser: the server the command starts, with the
 * built app (run `pnpm build` first), on a temporary folder.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDesk, type Desk } from "../src/server/server.js";
import { closeBrowser, watchedPage, type Watched } from "./browser.js";

const appDir = fileURLToPath(new URL("../dist/app", import.meta.url));
let scratch: string;
let folder: string;
let desk: Desk;
let w: Watched;

const LAUNCH = "# Launch\n\nThe launch moves to the second week of May.\n\nTeams: ten teams.\n";
const WEEKLY = "# Weekly\n\n```mica-recipe\nevery: fri\nby: 16:00\nchanges: suggest\n---\nSummarise what changed this week.\n```\n";

/** The thread lines written beside notes/Launch.md. */
async function lines(): Promise<{ kind: string; thread: string; actor: { name: string; via?: string }; body?: string }[]> {
  const mica = path.join(folder, "notes", ".mica");
  const [key] = await fs.readdir(mica);
  const text = await fs.readFile(path.join(mica, key as string, "comments", "comments.jsonl"), "utf8");
  return text.split("\n").filter(Boolean).map((l) => JSON.parse(l));
}

/** Select one whole line of the source, by its text. */
async function selectLine(text: string): Promise<void> {
  await w.page.locator(".cm-line", { hasText: text }).click();
  await w.page.keyboard.press("Home");
  await w.page.keyboard.press("Shift+End");
}

/** Fill the open dialog's field and press its button. */
async function answer(value: string, submit: string): Promise<void> {
  const dialog = w.page.locator("dialog[open]");
  await dialog.locator("textarea, input").fill(value);
  await dialog.getByRole("button", { name: submit, exact: true }).click();
}

beforeAll(async () => {
  scratch = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "desk-local-")));
  folder = path.join(scratch, "folder");
  await fs.mkdir(path.join(folder, "notes"), { recursive: true });
  await fs.writeFile(path.join(folder, "notes", "Launch.md"), LAUNCH);
  await fs.writeFile(path.join(folder, "Readme.md"), "# Readme\n\nSee [the launch](notes/Launch.md).\n");
  await fs.writeFile(path.join(folder, "Weekly.md"), WEEKLY);
  desk = await startDesk({ folder, appDir, configDir: path.join(scratch, "config") });
  w = await watchedPage(desk.origin);
});

afterAll(async () => {
  await closeBrowser();
  await desk?.close();
  if (scratch) await fs.rm(scratch, { recursive: true, force: true });
});

describe("LOCAL mode", () => {
  it("exchanges the address for a session and shows the folder's documents", async () => {
    await w.page.goto(desk.url);
    expect(new URL(w.page.url()).search).toBe("");
    await w.page.getByRole("button", { name: "Launch" }).waitFor();
    await w.page.getByRole("button", { name: "Readme" }).waitFor();
    expect(await w.page.locator(".folder-name").innerText()).toBe("folder");
  });

  it("opens a document, edits it and saves it through the server, asking for a name first", async () => {
    await w.page.getByRole("button", { name: "Launch" }).click();
    await w.page.locator(".cm-content").waitFor();
    await w.page.locator(".cm-content").click();
    await w.page.keyboard.press("ControlOrMeta+End");
    await w.page.keyboard.type("Owner: Ines.\n");
    await w.page.keyboard.press("ControlOrMeta+s");
    const name = w.page.getByLabel("Name written into the files");
    await name.fill("Ines Okafor");
    await w.page.getByRole("button", { name: "Use this name" }).click();
    await expect.poll(async () => fs.readFile(path.join(folder, "notes", "Launch.md"), "utf8")).toBe(`${LAUNCH}Owner: Ines.\n`);
    expect(JSON.parse(await fs.readFile(path.join(scratch, "config", "desk.json"), "utf8"))).toEqual({ name: "Ines Okafor" });
  });

  it("refuses to save over a change made underneath, and keeps the person's text as a copy", async () => {
    await w.page.locator(".cm-content").click();
    await w.page.keyboard.press("ControlOrMeta+End");
    await w.page.keyboard.type("Mine.\n");
    const theirs = `${LAUNCH}Owner: Ines.\nTheirs.\n`;
    await fs.writeFile(path.join(folder, "notes", "Launch.md"), theirs);
    await w.page.keyboard.press("ControlOrMeta+s");
    await w.page.getByRole("heading", { name: "The document changed on disk" }).waitFor();
    expect(await fs.readFile(path.join(folder, "notes", "Launch.md"), "utf8")).toBe(theirs);
    await w.page.getByRole("button", { name: "Keep mine as a copy" }).click();
    await expect.poll(async () => (await fs.readdir(path.join(folder, "notes"))).length).toBe(2);
    const copy = (await fs.readdir(path.join(folder, "notes"))).find((n) => n.includes("my copy")) as string;
    expect(await fs.readFile(path.join(folder, "notes", copy), "utf8")).toBe(`${LAUNCH}Owner: Ines.\nMine.\n`);
    await expect.poll(async () => w.page.locator(".cm-content").innerText()).toContain("Theirs.");
    expect(await fs.readFile(path.join(folder, "notes", "Launch.md"), "utf8")).toBe(theirs);
  });

  it("follows a link in the preview to another document", async () => {
    await w.page.getByRole("button", { name: "Readme" }).click();
    await w.page.locator(".preview-body a.preview-doc-link").click();
    await expect.poll(async () => w.page.locator("#doc-title").innerText()).toBe("notes/Launch.md");
  });

  it("comments on a selection, writing the marker and the thread through the server", async () => {
    await w.page.getByRole("button", { name: "Launch", exact: true }).click();
    await selectLine("The launch moves to");
    await w.page.locator(".doc-tools").getByRole("button", { name: "Comment" }).click();
    await answer("Is this final?", "Comment");
    await expect.poll(async () => (await lines()).map((l) => l.kind)).toEqual(["anchor", "comment"]);
    const [, comment] = await lines();
    expect(comment).toMatchObject({ actor: { name: "Ines Okafor" }, body: "Is this final?" });
    expect(comment?.actor.via).toBeUndefined();
    const disk = await fs.readFile(path.join(folder, "notes", "Launch.md"), "utf8");
    expect(disk).toContain(`<!--mica:c:${comment?.thread}-->`);
    await w.page.locator("article.thread", { hasText: "Is this final?" }).waitFor();
  });

  it("replies under a second name, then resolves", async () => {
    await w.page.getByRole("button", { name: "Your name is Ines Okafor. Change it" }).click();
    await answer("Tomas Lind", "Use this name");
    const card = w.page.locator("article.thread", { hasText: "Is this final?" });
    await card.getByRole("button", { name: "Reply" }).click();
    await answer("Yes, agreed on Monday.", "Reply");
    await expect.poll(async () => (await lines()).at(-1)).toMatchObject({ kind: "comment", actor: { name: "Tomas Lind" }, body: "Yes, agreed on Monday." });
    await card.locator(".comment-body", { hasText: "Yes, agreed on Monday." }).waitFor();
    await card.getByRole("button", { name: "Resolve" }).click();
    await expect.poll(async () => (await lines()).at(-1)?.kind).toBe("resolve");
    await card.waitFor({ state: "detached" });
  });

  it("suggests a change and accepts it", async () => {
    await selectLine("Teams:");
    await w.page.locator(".doc-tools").getByRole("button", { name: "Suggest" }).click();
    await answer("Teams: twelve teams.", "Suggest");
    const card = w.page.locator("article.thread", { hasText: "Suggested replacement" });
    await card.waitFor();
    await card.getByRole("button", { name: "Accept" }).click();
    await expect.poll(async () => (await lines()).slice(-2).map((l) => l.kind)).toEqual(["accept", "resolve"]);
    const disk = await fs.readFile(path.join(folder, "notes", "Launch.md"), "utf8");
    expect(disk).toContain("Teams: twelve teams.");
    expect(disk).not.toContain("ten teams");
    expect(disk).not.toMatch(/mica:s/);
  });

  it("refuses an action when the file changed underneath, writing nothing (spec 8.5)", async () => {
    const before = (await lines()).length;
    const file = path.join(folder, "notes", "Launch.md");
    // Unsaved edits keep the poll from reloading, so the action itself meets the change.
    await w.page.locator(".cm-content").click();
    await w.page.keyboard.press("ControlOrMeta+End");
    await w.page.keyboard.type("Mine again.\n");
    await selectLine("Teams:");
    const theirs = `${await fs.readFile(file, "utf8")}Theirs again.\n`;
    await fs.writeFile(file, theirs);
    await w.page.locator(".doc-tools").getByRole("button", { name: "Comment" }).click();
    await answer("Too late?", "Comment");
    await w.page.getByRole("heading", { name: "The document changed on disk" }).waitFor();
    await w.page.locator("dialog[open]").getByRole("button", { name: "Reload and lose my changes" }).click();
    await expect.poll(async () => w.page.locator(".cm-content").innerText()).toContain("Theirs again.");
    expect(await fs.readFile(file, "utf8")).toBe(theirs);
    expect((await lines()).length).toBe(before);
  });

  it("writes nothing when the text changed while the person was writing a comment", async () => {
    const before = (await lines()).length;
    const file = path.join(folder, "notes", "Launch.md");
    await selectLine("Teams:");
    await w.page.locator(".doc-tools").getByRole("button", { name: "Comment" }).click();
    const theirs = `${await fs.readFile(file, "utf8")}And again.\n`;
    await fs.writeFile(file, theirs);
    await expect.poll(async () => w.page.locator(".cm-content").innerText(), { timeout: 10_000 }).toContain("And again.");
    await answer("Still here?", "Comment");
    await w.page.locator(".banner", { hasText: "changed while you were writing" }).waitFor();
    expect(await fs.readFile(file, "utf8")).toBe(theirs);
    expect((await lines()).length).toBe(before);
  });

  it("lists problems and approves a recipe with the command's own records", async () => {
    await w.page.getByRole("tab", { name: /Problems/ }).click();
    await w.page.locator("#panel-problems").getByText(/Checked this document/).waitFor();
    await w.page.getByRole("button", { name: "Weekly" }).click();
    await w.page.getByRole("tab", { name: /Recipe/ }).click();
    const panel = w.page.locator("#panel-recipe");
    await panel.getByText("Every Friday, at 16:00 (UTC).").waitFor();
    await panel.getByText("Not approved. It will not run until it is approved.").waitFor();
    await panel.getByRole("button", { name: "Approve this recipe" }).click();
    await w.page.locator("dialog[open]").getByRole("button", { name: "Approve", exact: true }).click();
    await panel.getByText("Approved on this computer.").waitFor();
    await panel.getByText(/Next due:/).waitFor();
    const approvals = (await fs.readFile(path.join(scratch, "config", "approvals.jsonl"), "utf8")).split("\n").filter(Boolean).map((l) => JSON.parse(l));
    expect(approvals).toEqual([expect.objectContaining({ root: folder, document: "Weekly.md", actor: expect.objectContaining({ name: "Tomas Lind" }) })]);
    expect(await fs.readFile(path.join(folder, "Weekly.md"), "utf8")).toBe(WEEKLY);
  });

  it("broke no policy, threw nothing and asked no other origin", () => {
    expect(w.violations).toEqual([]);
    expect(w.errors).toEqual([]);
    expect(w.foreign).toEqual([]);
  });
});

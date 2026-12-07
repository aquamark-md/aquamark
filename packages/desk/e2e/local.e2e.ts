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

beforeAll(async () => {
  scratch = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "desk-local-")));
  folder = path.join(scratch, "folder");
  await fs.mkdir(path.join(folder, "notes"), { recursive: true });
  await fs.writeFile(path.join(folder, "notes", "Launch.md"), LAUNCH);
  await fs.writeFile(path.join(folder, "Readme.md"), "# Readme\n\nSee [the launch](notes/Launch.md).\n");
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

  it("broke no policy, threw nothing and asked no other origin", () => {
    expect(w.violations).toEqual([]);
    expect(w.errors).toEqual([]);
    expect(w.foreign).toEqual([]);
  });
});

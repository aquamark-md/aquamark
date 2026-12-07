// SPDX-License-Identifier: MIT
/**
 * The hosted build, as built (run `pnpm build` first), served as static
 * files: the first screen, then a whole review on the sample folder in the
 * browser's own storage, with no request to another origin and no policy
 * violation.
 */
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeBrowser, watchedPage, type Watched } from "./browser.js";
import { serveFolder, type Served } from "./serve.js";

const hostedDir = fileURLToPath(new URL("../dist/hosted", import.meta.url));
let served: Served;
let w: Watched;

/** Fill the open dialog's field and press its button. */
async function answer(value: string, submit: string): Promise<void> {
  const dialog = w.page.locator("dialog[open]");
  await dialog.locator("textarea, input").fill(value);
  await dialog.getByRole("button", { name: submit, exact: true }).click();
}

beforeAll(async () => {
  served = await serveFolder(hostedDir);
  w = await watchedPage(served.origin);
});

afterAll(async () => {
  await closeBrowser();
  await served?.close();
});

describe("the hosted build", () => {
  it("is static, with relative paths, and enforces its policy and trusted types from the page itself", async () => {
    const html = await fs.readFile(`${hostedDir}/index.html`, "utf8");
    const policy = /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? "";
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self'");
    expect(policy).toContain("require-trusted-types-for 'script'");
    expect(policy).not.toMatch(/unsafe-inline|unsafe-eval|https?:/);
    const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1] as string);
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) expect(r.startsWith("./")).toBe(true);
    expect(html).not.toMatch(/<script>|serviceWorker/);
    const assets = await fs.readdir(`${hostedDir}/assets`);
    for (const a of assets.filter((n) => n.endsWith(".js"))) {
      expect(await fs.readFile(`${hostedDir}/assets/${a}`, "utf8")).not.toContain("serviceWorker");
    }
  });

  it("says on the first screen that files stay on the computer, and offers a folder and the sample", async () => {
    await w.page.goto(`${served.origin}/index.html`);
    await w.page.getByText("Your files stay on your computer: the browser opens them directly, and nothing is uploaded.").waitFor();
    await w.page.getByRole("button", { name: "Try the sample" }).waitFor();
    expect(await w.page.getByRole("button", { name: "Open a folder" }).count()).toBe(1);
  });

  it("copies the sample into the browser's storage and opens it", async () => {
    await w.page.getByRole("button", { name: "Try the sample" }).click();
    await expect.poll(async () => w.page.locator("#doc-title").innerText()).toBe("Welcome.md");
    for (const name of ["Welcome", "Launch plan", "Weekly summary", "Kickoff"]) await w.page.getByRole("button", { name, exact: true }).waitFor();
  });

  it("lists the sample's broken link among the folder's problems", async () => {
    await w.page.getByRole("tab", { name: /Problems/ }).click();
    await w.page.getByRole("button", { name: "Check the whole folder" }).click();
    await w.page.locator("#panel-problems").getByText("Checked the whole folder (4 documents)", { exact: false }).waitFor();
    const findings = await w.page.locator("#panel-problems li.finding").allInnerTexts();
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain("Launch plan.md, line 8");
    expect(findings[0]).toContain("A link leads to a file that is not there.");
  });

  it("reviews the launch plan: reply, accept the waiting suggestion, resolve, comment", async () => {
    await w.page.getByRole("tab", { name: /Threads/ }).click();
    await w.page.getByRole("button", { name: "Launch plan", exact: true }).click();
    const open = w.page.locator("article.thread", { hasText: "Is twelve still right" });
    await open.waitFor();
    await open.getByRole("button", { name: "Reply" }).click();
    await answer("Ten is confirmed.", "Reply");
    // The first write asks for a name.
    await answer("Ana Duarte", "Use this name");
    await open.locator(".comment-body", { hasText: "Ten is confirmed." }).waitFor();
    await expect.poll(async () => open.locator(".who").allInnerTexts()).toEqual(["Ines Okafor", "Tomas Lind", "Ana Duarte"]);

    const suggestion = w.page.locator("article.thread", { hasText: "Suggested replacement" });
    expect(await suggestion.locator(".proposal").innerText()).toBe("Replace second week of May with third week of May");
    await suggestion.getByRole("button", { name: "Accept" }).click();
    await suggestion.waitFor({ state: "detached" });
    await expect.poll(async () => w.page.locator(".cm-content").innerText()).toContain("in the third week of May.");

    await open.getByRole("button", { name: "Resolve" }).click();
    await open.waitFor({ state: "detached" });

    await w.page.locator(".cm-line", { hasText: "Who signs off" }).click();
    await w.page.keyboard.press("End");
    await w.page.keyboard.press("Shift+Home");
    await w.page.locator(".doc-tools").getByRole("button", { name: "Comment" }).click();
    await answer("Ines, can you take this?", "Comment");
    await w.page.locator("article.thread", { hasText: "Ines, can you take this?" }).waitFor();
    expect(await w.page.locator("#thread-filter").inputValue()).toBe("open");
    await w.page.locator("#thread-filter").selectOption("all");
    expect(await w.page.locator("article.thread").count()).toBe(3);
  });

  it("shows the recipe read-only, and says why", async () => {
    await w.page.getByRole("button", { name: "Weekly summary", exact: true }).click();
    await w.page.getByRole("tab", { name: /Recipe/ }).click();
    const panel = w.page.locator("#panel-recipe");
    await panel.getByText("Every Friday, at 16:00 (Europe/Lisbon time).").waitFor();
    await panel.getByText(/a browser has nowhere outside the folder to keep one/).waitFor();
    expect(await panel.getByRole("button").count()).toBe(0);
  });

  it("keeps the person's copy of the sample in the browser, and can start again", async () => {
    await w.page.reload();
    await w.page.getByRole("button", { name: "Try the sample" }).click();
    await w.page.locator("dialog[open]").getByRole("button", { name: "Continue with my copy" }).click();
    await w.page.getByRole("button", { name: "Launch plan", exact: true }).click();
    await expect.poll(async () => w.page.locator(".cm-content").innerText()).toContain("in the third week of May.");
    await w.page.getByRole("button", { name: "Close folder" }).click();
    await w.page.getByRole("button", { name: "Try the sample" }).click();
    await w.page.locator("dialog[open]").getByRole("button", { name: "Start again" }).click();
    await w.page.getByRole("button", { name: "Launch plan", exact: true }).click();
    await expect.poll(async () => w.page.locator(".cm-content").innerText()).toContain("in the second week of May");
  });

  it("broke no policy, threw nothing and asked no other origin", () => {
    expect(w.violations).toEqual([]);
    expect(w.errors).toEqual([]);
    expect(w.foreign).toEqual([]);
  });
});

// SPDX-License-Identifier: MIT
/**
 * In a real browser, under the hosted app's content security policy: the
 * storage contract against the origin-private file system, and the app on a
 * document, with no request to another origin and no policy violation.
 */
import fs from "node:fs/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeBrowser, watchedPage } from "./browser.js";
import { buildPages } from "./build.js";
import { serveFolder, type Served } from "./serve.js";

let out: string;
let served: Served;

beforeAll(async () => {
  out = await buildPages();
  served = await serveFolder(out);
});

afterAll(async () => {
  await closeBrowser();
  await served?.close();
  if (out) await fs.rm(out, { recursive: true, force: true });
});

describe("in the browser", () => {
  it("the harness page has the hosted app's content security policy", async () => {
    const csp = (html: string) => /http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1];
    const hosted = await fs.readFile(new URL("../app/hosted/index.html", import.meta.url), "utf8");
    const harness = await fs.readFile(new URL("./pages/index.html", import.meta.url), "utf8");
    expect(csp(harness)).toBeTruthy();
    expect(csp(harness)).toBe(csp(hosted));
  });

  it("the watcher sees a policy violation and a request to another origin", async () => {
    const w = await watchedPage(served.origin);
    await w.page.goto(`${served.origin}/index.html#contract`);
    await w.page.evaluate(() => {
      const style = document.createElement("style");
      style.textContent = "body { color: red }";
      document.head.append(style);
      const img = document.createElement("img");
      img.src = "http://example.invalid/x.png";
      document.body.append(img);
    });
    await w.page.waitForTimeout(200);
    expect(w.violations.some((v) => v.startsWith("style-src"))).toBe(true);
    expect(w.violations.some((v) => v.startsWith("img-src"))).toBe(true);
    await w.page.context().close();
  });

  it("the origin-private backend passes the storage contract", async () => {
    const w = await watchedPage(served.origin);
    await w.page.goto(`${served.origin}/index.html#contract`);
    await w.page.waitForFunction(() => window.__done !== undefined, null, { timeout: 60_000 });
    const results = (await w.page.evaluate(() => window.__done)) as { name: string; error: string | null }[];
    expect(results.length).toBeGreaterThan(10);
    expect(results.filter((r) => r.error !== null)).toEqual([]);
    expect(w.violations).toEqual([]);
    expect(w.foreign).toEqual([]);
    await w.page.context().close();
  });

  it("the app shows a document with its markers hidden, under the policy, with nothing from elsewhere", async () => {
    const w = await watchedPage(served.origin);
    await w.page.goto(`${served.origin}/index.html#app`);
    await w.page.waitForFunction(() => window.__done !== undefined, null, { timeout: 60_000 });
    expect(await w.page.evaluate(() => window.__done)).toBe(true);
    const editorText = await w.page.locator(".cm-content").innerText();
    expect(editorText).toContain("the second week of May");
    expect(editorText).not.toContain("mica:c");
    const anchor = w.page.locator(".cm-content .am-anchor");
    expect(await anchor.count()).toBeGreaterThan(0);
    const preview = await w.page.locator(".preview-body").innerText();
    expect(preview).toContain("The launch moves to the second week of May.");
    expect(preview).toContain("<script>");
    expect(await w.page.evaluate(() => (window as unknown as { __ran?: boolean }).__ran)).toBeUndefined();
    expect(w.violations).toEqual([]);
    expect(w.errors).toEqual([]);
    expect(w.foreign).toEqual([]);
    await w.page.context().close();
  });
});

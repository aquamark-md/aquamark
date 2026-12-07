// SPDX-License-Identifier: MIT
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PAGE_POLICY, REPO_URL, build, renderSpec } from "../build.mjs";

const repo = path.resolve(import.meta.dirname, "..", "..");
let out: string;
const read = (p: string) => fs.readFile(path.join(out, p), "utf8");

beforeAll(async () => {
  out = await build(await fs.mkdtemp(path.join(os.tmpdir(), "site-")));
});

afterAll(async () => {
  if (out) await fs.rm(out, { recursive: true, force: true });
});

describe("the site", () => {
  it("has a landing page, the specification, the review app and one style sheet", async () => {
    const files = (await fs.readdir(out, { recursive: true })).map((f) => f.split(path.sep).join("/")).sort();
    expect(files).toEqual(expect.arrayContaining(["index.html", "spec/index.html", "style.css", "app/index.html"]));
    expect(files.filter((f) => !f.startsWith("app/") && !["index.html", "spec/index.html", "style.css", "app", "spec"].includes(f))).toEqual([]);
    expect(await read("app/index.html")).toBe(await fs.readFile(path.join(repo, "packages/desk/dist/hosted/index.html"), "utf8"));
  });

  it("serves pages that load nothing but their own style sheet, with no script and no tracking", async () => {
    for (const p of ["index.html", "spec/index.html"]) {
      const html = await read(p);
      expect(/http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1]).toBe(PAGE_POLICY);
      expect(html).not.toMatch(/<script|<iframe|<img|<link[^>]+href="https?:|@import|url\(/i);
      const loads = [...html.matchAll(/<link[^>]*href="([^"]+)"/g)].map((m) => m[1]);
      expect(loads).toEqual([p === "index.html" ? "style.css" : "../style.css"]);
      for (const [, href] of html.matchAll(/<a[^>]*href="([^"]+)"/g)) {
        if (/^https?:/.test(href as string)) expect(href === REPO_URL || (href as string).startsWith(`${REPO_URL}/`)).toBe(true);
      }
    }
    expect(await read("style.css")).not.toMatch(/@import|url\(/);
  });

  it("links the specification, the app and the source from the landing page", async () => {
    const html = await read("index.html");
    expect(html).toContain('href="spec/"');
    expect(html).toContain('href="app/"');
    expect(html).toContain(`href="${REPO_URL}"`);
  });

  it("renders every heading of the specification with its fragment, and a table of contents that resolves", async () => {
    const html = await read("spec/index.html");
    const spec = await fs.readFile(path.join(repo, "spec/spec.md"), "utf8");
    const headings = [...spec.matchAll(/^(#{2,3}) (.+)$/gm)].filter((m) => !/<!--/.test(m[2] as string));
    const ids = new Set([...html.matchAll(/<h[1-6] id="([^"]+)"/g)].map((m) => m[1]));
    expect(ids.has("1-design-goals")).toBe(true);
    expect(ids.has("41-grammar")).toBe(true);
    const toc = [...html.matchAll(/<li class="toc-\d"><a href="#([^"]+)"/g)].map((m) => m[1]);
    expect(toc.length).toBe(headings.length);
    for (const id of toc) expect(ids.has(id)).toBe(true);
  });

  it("shows raw HTML and markers in the specification as text", async () => {
    const html = await read("spec/index.html");
    expect(html).not.toContain("<!--");
    expect(html).toContain("&lt;!--mica:c:TOKEN--&gt;");
    const r = renderSpec("# T\n\n<script>alert(1)</script>\n\nText <b onclick=\"x\">bold</b> and ![pic](https://example.invalid/a.png).\n").html;
    expect(r).not.toMatch(/<script|<b |<img/);
    expect(r).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("refuses to build without the review app, writing nothing", async () => {
    const empty = await fs.mkdtemp(path.join(os.tmpdir(), "site-empty-"));
    const target = path.join(empty, "out");
    await expect(build(target, path.join(empty, "no-app"))).rejects.toThrow("the hosted review app is not built");
    await expect(fs.access(target)).rejects.toThrow();
    await fs.rm(empty, { recursive: true, force: true });
  });
});

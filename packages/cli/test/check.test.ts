// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it } from "vitest";
import type { FileStore } from "@aquamark/core";
import * as ops from "../src/ops/index.js";
import { run, sandbox, spawnCli, type Sandbox } from "./helpers.js";

let sb: Sandbox;
afterEach(() => sb?.cleanup());

const CLEAN = {
  "docs/Guide.md": "# Guide\n\n## Install\n\nSee [the plan](Plan.md#goals), [[Plan]], [top](#install) and [home](mica://doc/abc123).\n",
  "docs/Plan.md": "# Plan\n\n## Goals\n\nShip it. <!--mica:c:Fine0Token-->Now<!--/mica:c:Fine0Token-->.\n",
  "docs/.mica/k1/manifest.json": '{"aquamark":"0.1","key":"k1","document":"Plan.md"}\n',
  "docs/.mica/k1/comments/comments.jsonl":
    '{"id":"a1b2c3d4e5f6","thread":"Fine0Token","kind":"comment","ts":"2026-11-01T10:00:00Z","actor":{"name":"Ola Brandt"},"body":"Good."}\n',
};

describe("check", () => {
  it("exits 0 on a clean tree; host id links are not problems", async () => {
    sb = sandbox(CLEAN);
    const r = await run(sb, ["check", "docs", "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ documents: 2, sidecars: 1, problems: [], warnings: [] });
    const text = await run(sb, ["check", "."]);
    expect(text.code).toBe(0);
    expect(text.stderr).toBe("2 documents checked, no problems\n");
  });

  it("reports every kind of problem by file and line, and exits 1", async () => {
    const big = { $schema: "x", data: { url: "https://example.com/data.json" }, mark: "bar" };
    sb = sandbox({
      ...CLEAN,
      "docs/Bad.md":
        "# Bad\n\nAn orphan <!--mica:c:Orphan0001--> here.\n\n[gone](Missing.md) [up](../../x.md) [nope](Plan.md#nowhere) [self](#nothing)\n\n" +
        "```mica-recipe\nevery: someday\nby: 08:00\n---\nDo it.\n```\n\n```vega-lite\n" +
        JSON.stringify(big) +
        "\n```\n",
      "docs/.mica/k2/manifest.json": '{"aquamark":"0.1","key":"k2","document":"Bad.md"}\n',
      "docs/.mica/k2/comments/comments.jsonl":
        "not json at all\n" +
        `{"id":"b1b2b3b4b5b6","thread":"Orphan0001","kind":"comment","ts":"2026-11-01T10:00:00Z","actor":{"name":"A"},"body":"${"x".repeat(4001)}"}\n` +
        '{"id":"short","thread":"Orphan0001","kind":"resolve","ts":"2026-11-01T10:00:00Z","actor":{"name":"A"}}\n' +
        '{"id":"short","thread":"Orphan0001","kind":"reopen","ts":"2026-11-01T10:00:00Z","actor":{"name":"A"}}\n',
      "docs/.mica/k3/manifest.json": "{broken",
      "docs/.mica/k4/manifest.json": '{"aquamark":"0.1","key":"k4","document":"Deleted.md"}\n',
    });
    const r = await run(sb, ["check", "docs", "--json"]);
    expect(r.code).toBe(1);
    const result = JSON.parse(r.stdout) as ops.CheckResult;
    const got = result.problems.map((p) => [p.file, p.line, p.code, p.detail]);
    expect(got).toEqual([
      ["docs/.mica/k2/comments/comments.jsonl", 1, "malformed_line", "invalid_json"],
      ["docs/.mica/k2/comments/comments.jsonl", 2, "line_over_bound", "too_long"],
      ["docs/.mica/k2/comments/comments.jsonl", 3, "invalid_line", "id:bad_format"],
      ["docs/.mica/k2/comments/comments.jsonl", 4, "duplicate_line_id", null],
      ["docs/.mica/k3/manifest.json", null, "malformed_manifest", null],
      ["docs/.mica/k4/manifest.json", null, "sidecar_without_document", null],
      ["docs/Bad.md", 3, "orphan_marker", null],
      ["docs/Bad.md", 5, "broken_link", null],
      ["docs/Bad.md", 5, "outside_link", null],
      ["docs/Bad.md", 5, "unknown_section", null],
      ["docs/Bad.md", 5, "unknown_section", null],
      ["docs/Bad.md", 8, "recipe_invalid", "bad_every"],
      ["docs/Bad.md", 14, "chart_policy", "url"],
    ]);
    // Problems never carry content.
    expect(r.stdout).not.toContain("orphan here");
    expect(r.stdout).not.toContain("not json at all");
    const text = await run(sb, ["check", "docs"]);
    expect(text.stdout).toContain("docs/Bad.md:3: orphan_marker\n");
    expect(text.stdout).toContain("docs/Bad.md:8: recipe_invalid (bad_every)\n");
  });

  it("reports an ambiguous sidecar and a sidecar found by token", async () => {
    const m = (k: string, d: string): string => `{"aquamark":"0.1","key":"${k}","document":"${d}"}\n`;
    sb = sandbox({
      "a/Doc.md": "Text.\n",
      "a/.mica/k1/manifest.json": m("k1", "Doc.md"),
      "a/.mica/k2/manifest.json": m("k2", "Doc.md"),
      "b/Renamed.md": "Hi <!--mica:c:Moved00001-->there<!--/mica:c:Moved00001-->.\n",
      "b/.mica/k1/manifest.json": m("k1", "Old.md"),
      "b/.mica/k1/comments/comments.jsonl":
        '{"id":"a1b2c3d4e5f6","thread":"Moved00001","kind":"comment","ts":"2026-11-01T10:00:00Z","actor":{"name":"A"},"body":"x"}\n',
    });
    const r = await run(sb, ["check", "a", "b/Renamed.md", "--json"]);
    expect(r.code).toBe(1);
    expect((JSON.parse(r.stdout) as ops.CheckResult).problems.map((p) => [p.file, p.code, p.detail])).toEqual([
      ["a/Doc.md", "ambiguous_sidecar", "2"],
      ["b/Renamed.md", "manifest_needs_repair", null],
    ]);
  });

  it("reports a thread file over 2 MiB without reading it", async () => {
    sb = sandbox({
      "Doc.md": "Text.\n",
      ".mica/k1/manifest.json": '{"aquamark":"0.1","key":"k1","document":"Doc.md"}\n',
      ".mica/k1/comments/comments.jsonl": "x".repeat(2 * 1024 * 1024 + 1),
    });
    const r = await run(sb, ["check", "Doc.md", "--json"]);
    expect(r.code).toBe(1);
    expect((JSON.parse(r.stdout) as ops.CheckResult).problems).toEqual([
      { file: ".mica/k1/comments/comments.jsonl", line: null, code: "file_too_large", detail: null },
    ]);
  });

  it("warns about a marker that needs a guard, without failing", async () => {
    sb = sandbox({
      "Notes.md":
        "Orders close at noon.\n<!--mica:c:Unguard001-->Late orders<!--/mica:c:Unguard001--> ship.\n\n" +
        "- &#8288;<!--mica:s+:Guarded001-->New <!--/mica:s:Guarded001-->rolls\n" +
        "- <!--mica:s-:Unguard002-->Old <!--/mica:s:Unguard002-->buns\n\n" +
        "Say <!--mica:c:Inline0001-->this<!--/mica:c:Inline0001--> inline.\n",
    });
    const r = await run(sb, ["check", "Notes.md", "--json"]);
    expect(r.code).toBe(0);
    const result = JSON.parse(r.stdout) as ops.CheckResult;
    expect(result.problems).toEqual([]);
    expect(result.warnings).toEqual([
      { file: "Notes.md", line: 2, code: "unguarded_marker", detail: null },
      { file: "Notes.md", line: 5, code: "unguarded_marker", detail: null },
    ]);
    const text = await run(sb, ["check", "Notes.md"]);
    expect(text.code).toBe(0);
    expect(text.stdout).toBe("Notes.md:2: warning: unguarded_marker\nNotes.md:5: warning: unguarded_marker\n");
    expect(text.stderr).toBe("1 document checked, no problems, 2 warnings\n");
    expect(text.stdout + text.stderr).not.toContain("Late orders");
  });

  it("lists problems and warnings together by line, and still fails on a problem", async () => {
    sb = sandbox({ "Notes.md": "<!--mica:c:Unguard001-->Late<!--/mica:c:Unguard001--> orders.\n\nAn orphan <!--mica:c:Orphan0001--> here.\n" });
    const text = await run(sb, ["check", "Notes.md"]);
    expect(text.code).toBe(1);
    expect(text.stdout).toBe("Notes.md:1: warning: unguarded_marker\nNotes.md:3: orphan_marker\n");
    expect(text.stderr).toBe("1 document checked, 1 problem, 1 warning\n");
  });

  it("exits 2 on a usage error and 1 on a missing path, from a real process", async () => {
    sb = sandbox(CLEAN);
    expect((await spawnCli(sb, ["check"])).code).toBe(2);
    expect((await spawnCli(sb, ["check", "docs", "--bogus"])).code).toBe(2);
    const missing = await spawnCli(sb, ["check", "nope.md"]);
    expect(missing.code).toBe(1);
    expect(missing.stderr).toContain("[not_found]");
    expect((await spawnCli(sb, ["check", "docs"])).code).toBe(0);
  });
});

describe("check: links to files that are not Markdown documents", () => {
  const TREE = {
    "docs/Home.md":
      "# Home\n\n[a](Page.mdx) [b](Page.mdx#intro) [c](img/logo.png) [d](img/logo.png#top) [e](../LICENSE) [f](../LICENSE#terms) [g](data.bin#x)\n\n" +
      "[m](img/missing.png) [[Page.mdx]] [n](Plan.md#nowhere) [p](Plan.md#goals)\n",
    "docs/Plan.md": "# Plan\n\n## Goals\n",
    "docs/Page.mdx": "# Intro\n",
    "docs/img/logo.png": "\u0089PNG binary",
    "docs/data.bin": "binary",
    LICENSE: "terms",
  };
  const OTHER = ["docs/Page.mdx", "docs/img/logo.png", "docs/data.bin", "LICENSE"];

  it("resolves them whatever their names end in, without checking their fragments", async () => {
    sb = sandbox(TREE);
    const r = await run(sb, ["check", "docs/Home.md", "--json"]);
    expect(r.code).toBe(1);
    const result = JSON.parse(r.stdout) as ops.CheckResult;
    // Only line 5 has problems: a missing image, a wiki link (Markdown documents only) and a missing section.
    expect(result.problems.map((p) => [p.file, p.line, p.code])).toEqual([
      ["docs/Home.md", 5, "broken_link"],
      ["docs/Home.md", 5, "broken_link"],
      ["docs/Home.md", 5, "unknown_section"],
    ]);
  });

  it("finds them by name and never reads one", async () => {
    sb = sandbox(TREE);
    const ws = await ops.openWorkspace(sb.root, { configDir: sb.config });
    const read: string[] = [];
    const store: FileStore = { ...ws.store, readText: (path) => (read.push(path), ws.store.readText(path)) };
    const result = await ops.check({ ...ws, store }, { paths: ["docs/Home.md"] });
    expect(result.problems).toHaveLength(3);
    expect(read).toContain("docs/Plan.md");
    expect(read.filter((p) => OTHER.includes(p))).toEqual([]);

    // Walking a folder reads an .mdx file only to report markers in it (spec 3), never for a link.
    read.length = 0;
    await ops.check({ ...ws, store }, { paths: ["docs"] });
    expect(read.filter((p) => OTHER.includes(p))).toEqual(["docs/Page.mdx"]);
  });
});

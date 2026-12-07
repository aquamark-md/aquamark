// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it } from "vitest";
import { memoryStore } from "@aquamark/core/threads";
import * as ops from "../src/ops/index.js";
import { run, sandbox, type Sandbox } from "./helpers.js";

let sb: Sandbox;
afterEach(() => sb?.cleanup());

const G = "&#8288;";
const BEFORE =
  "# Orders\n\nOrders close at noon.\n<!--mica:c:Unguard001-->Late orders<!--/mica:c:Unguard001--> ship.\r\n\n" +
  `- ${G}<!--mica:s+:Guarded001-->New <!--/mica:s:Guarded001-->rolls\n` +
  "> <!--mica:s-:Unguard002-->Old <!--/mica:s:Unguard002-->buns\n\n" +
  "<!--mica:c:Alone00001-->\nSay <!--mica:c:Inline0001-->this<!--/mica:c:Inline0001--> inline.<!--/mica:c:Alone00001-->\n\n" +
  "```\n<!--mica:c:InCode0001-->code<!--/mica:c:InCode0001-->\n```\n";
const AFTER = BEFORE.replace("<!--mica:c:Unguard001-->", `${G}<!--mica:c:Unguard001-->`).replace(
  "<!--mica:s-:Unguard002-->",
  `${G}<!--mica:s-:Unguard002-->`,
);
const THREADS = '{"id":"a1b2c3d4e5f6","thread":"Unguard001","kind":"comment","ts":"2026-11-01T10:00:00Z","actor":{"name":"Ola Brandt"},"body":"Why?"}\n';

describe("repair", () => {
  it("adds the missing guards, changes nothing else, and reports a count", async () => {
    sb = sandbox({ "Notes.md": BEFORE, ".mica/k1/manifest.json": '{"aquamark":"0.1","key":"k1","document":"Notes.md"}\n', ".mica/k1/comments/comments.jsonl": THREADS });
    const r = await run(sb, ["repair", "Notes.md", "--actor", "Ola Brandt"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("2 guards added\n");
    expect(sb.read("Notes.md")).toBe(AFTER);
    expect(sb.read(".mica/k1/comments/comments.jsonl")).toBe(THREADS);
    const check = await run(sb, ["check", "Notes.md", "--json"]);
    expect((JSON.parse(check.stdout) as ops.CheckResult).warnings).toEqual([]);
  });

  it("leaves a document with no missing guard untouched", async () => {
    sb = sandbox({ "Notes.md": AFTER });
    const r = await run(sb, ["repair", "Notes.md", "--actor", "Ola Brandt", "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ doc: "Notes.md", guardsAdded: 0, documentChanged: false });
    expect(sb.read("Notes.md")).toBe(AFTER);
    expect((await run(sb, ["repair", "Notes.md", "--actor", "Ola Brandt"])).stdout).toBe("no guards missing\n");
  });

  it("answers in JSON with counts only", async () => {
    sb = sandbox({ "Notes.md": BEFORE });
    const r = await run(sb, ["repair", "Notes.md", "--actor", "Ola Brandt", "--json"]);
    expect(JSON.parse(r.stdout)).toEqual({ doc: "Notes.md", guardsAdded: 2, documentChanged: true });
    expect(r.stdout).not.toContain("Late orders");
  });

  it("refuses without an actor, and takes one document", async () => {
    sb = sandbox({ "Notes.md": BEFORE, "Other.md": BEFORE });
    const none = await run(sb, ["repair", "Notes.md"]);
    expect(none.code).toBe(2);
    expect(sb.read("Notes.md")).toBe(BEFORE);
    expect((await run(sb, ["repair", "Notes.md", "Other.md", "--actor", "Ola Brandt"])).code).toBe(2);
    expect((await run(sb, ["repair", "--actor", "Ola Brandt"])).code).toBe(2);
    expect((await run(sb, ["repair", "Notes.md", "--actor", "Ola Brandt", "--quote", "x"])).code).toBe(2);
  });

  it("refuses when the document changed after it was read", async () => {
    const inner = memoryStore({ "Notes.md": BEFORE });
    let reads = 0;
    const store = {
      ...inner,
      async readText(p: string) {
        const text = await inner.readText(p);
        if (p === "Notes.md" && text !== null && ++reads === 1) await inner.writeText(p, text + "More.\n");
        return text;
      },
    };
    const ws: ops.Workspace = { root: "/nowhere", store };
    await expect(ops.repair(ws, { doc: "Notes.md", actor: { name: "Ola Brandt" } })).rejects.toMatchObject({ code: "stale_document" });
    expect(await store.readText("Notes.md")).toBe(BEFORE + "More.\n");
  });

  it("fails on a missing document", async () => {
    sb = sandbox({});
    const r = await run(sb, ["repair", "Gone.md", "--actor", "Ola Brandt"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[not_found]");
  });
});

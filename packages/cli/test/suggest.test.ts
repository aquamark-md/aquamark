// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it } from "vitest";
import { markers } from "@aquamark/core";
import type * as ops from "../src/ops/index.js";
import { run, sandbox, threadLines, type Sandbox } from "./helpers.js";

const BUDGET =
  "# Budget\n\n| Item | Cost |\n|---|---|\n| Hall | $1,200 |\n| Catering | $800 |\n\nThe deposit is due on 14 May. We will also print 500 flyers.\n\nStaff come from the north office.\n";

let sb: Sandbox;
afterEach(() => sb?.cleanup());

async function suggest(args: string[]): Promise<string> {
  const r = await run(sb, ["suggest", "add", "plans/Budget.md", ...args, "--actor", "Priya Raman", "--via", "desk-agent"]);
  expect(r.code, r.stderr).toBe(0);
  return r.stdout.trim();
}

describe("suggest", () => {
  it("adds a replacement with a body, byte-clean", async () => {
    sb = sandbox({ "plans/Budget.md": BUDGET });
    const t = await suggest(["--quote", "14 May", "--with", "21 May", "--body", "Matches the launch."]);
    const doc = sb.read("plans/Budget.md");
    expect(doc).toBe(BUDGET.replace("14 May", `<!--mica:s-:${t}-->14 May<!--/mica:s:${t}--><!--mica:s+:${t}-->21 May<!--/mica:s:${t}-->`));
    expect(markers.reject(doc, t)).toBe(BUDGET);
    expect(markers.accept(doc, t)).toBe(BUDGET.replace("14 May", "21 May"));
    const lines = threadLines(sb);
    expect(lines.map((l) => l.kind)).toEqual(["anchor", "comment"]);
    expect(lines[0]).toMatchObject({ shape: "replace", quote: "14 May", heading: "Budget" });
  });

  it("adds a deletion and an insertion", async () => {
    sb = sandbox({ "plans/Budget.md": BUDGET });
    const d = await suggest(["--quote", " We will also print 500 flyers.", "--delete"]);
    const i = await suggest(["--after", "the north office", "--insert", " and the harbour office"]);
    const b = await suggest(["--before", "Staff", "--insert", "All "]);
    const doc = sb.read("plans/Budget.md");
    expect(markers.shape(doc, d)).toEqual({ kind: "delete", deleted: " We will also print 500 flyers.", inserted: "" });
    expect(markers.shape(doc, i)).toEqual({ kind: "insert", deleted: "", inserted: " and the harbour office" });
    expect(markers.shape(doc, b)?.kind).toBe("insert");
    expect(markers.strip(doc)).toBe(BUDGET.replace("north office", "north office and the harbour office").replace("Staff", "All Staff"));
    expect(threadLines(sb).filter((l) => l.kind === "anchor").map((l) => [l.shape, l.quote])).toEqual([
      ["delete", " We will also print 500 flyers."],
      ["insert", " and the harbour office"],
      ["insert", "All "],
    ]);
  });

  it("guards a suggestion that begins a line; accept and reject take the guard with it", async () => {
    sb = sandbox({ "plans/Budget.md": BUDGET });
    const t = await suggest(["--quote", "Staff", "--with", "Volunteers", "--body", "Clearer."]);
    const doc = sb.read("plans/Budget.md");
    expect(doc).toContain(`\n\n&#8288;<!--mica:s-:${t}-->Staff<!--/mica:s:${t}--><!--mica:s+:${t}-->Volunteers<!--/mica:s:${t}--> come`);
    expect(threadLines(sb)[0]).toMatchObject({ shape: "replace", quote: "Staff" });
    const list = JSON.parse((await run(sb, ["comments", "list", "plans/Budget.md", "--json"])).stdout) as ops.ListResult;
    expect(list.threads[0]?.suggestion).toEqual({ kind: "replace", deleted: "Staff", inserted: "Volunteers" });
    const r = await run(sb, ["suggest", "reject", "plans/Budget.md", "--thread", t, "--actor", "Priya Raman"]);
    expect(r.code).toBe(0);
    expect(sb.read("plans/Budget.md")).toBe(BUDGET);
  });

  it("keeps a suggestion in a table cell inside the cell", async () => {
    sb = sandbox({ "plans/Budget.md": BUDGET });
    const t = await suggest(["--quote", "$800", "--with", "$950"]);
    const doc = sb.read("plans/Budget.md");
    expect(doc).toContain(`| Catering | <!--mica:s-:${t}-->$800<!--/mica:s:${t}--><!--mica:s+:${t}-->$950<!--/mica:s:${t}--> |`);
  });

  it("refuses contradictory or incomplete forms with exit 2", async () => {
    sb = sandbox({ "plans/Budget.md": BUDGET });
    for (const args of [
      ["--quote", "14 May"],
      ["--quote", "14 May", "--with", "x", "--delete"],
      ["--after", "x", "--before", "y", "--insert", "z"],
      ["--insert", "z"],
      ["--quote", "14 May", "--with", ""],
      ["--quote", "14 May", "--after", "x", "--insert", "y"],
    ]) {
      const r = await run(sb, ["suggest", "add", "plans/Budget.md", ...args, "--actor", "A"]);
      expect(r.code, args.join(" ")).toBe(2);
    }
    expect(sb.files()).toEqual({ "plans/Budget.md": BUDGET });
  });

  it("refuses a suggestion inside another suggestion (spec 5.6)", async () => {
    sb = sandbox({ "plans/Budget.md": BUDGET });
    await suggest(["--quote", "14 May", "--with", "21 May"]);
    const before = sb.read("plans/Budget.md");
    const r = await run(sb, ["suggest", "add", "plans/Budget.md", "--quote", "May", "--with", "June", "--actor", "A"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[inside_suggestion]");
    expect(sb.read("plans/Budget.md")).toBe(before);
  });

  it("accepts one suggestion, records accept and resolve, and leaves the other pending", async () => {
    sb = sandbox({ "plans/Budget.md": BUDGET });
    const a = await suggest(["--quote", "14 May", "--with", "21 May"]);
    const b = await suggest(["--after", "the north office", "--insert", " and the harbour office"]);
    const r = await run(sb, ["suggest", "accept", "plans/Budget.md", "--thread", a, "--actor", "Tomas Lind", "--via", "desk-agent"]);
    expect(r.stdout).toBe(`${a} accepted\n`);
    const doc = sb.read("plans/Budget.md");
    expect(markers.strip(doc)).toBe(BUDGET.replace("14 May", "21 May").replace("north office", "north office and the harbour office"));
    expect(doc).toContain(`<!--mica:s+:${b}-->`);
    const mine = threadLines(sb).filter((l) => l.thread === a);
    expect(mine.map((l) => l.kind)).toEqual(["anchor", "accept", "resolve"]);
    expect(mine[1]).toMatchObject({ shape: "replace", actor: { name: "Tomas Lind", via: "desk-agent" } });

    const list = JSON.parse((await run(sb, ["comments", "list", "plans/Budget.md", "--all", "--json"])).stdout) as ops.ListResult;
    const decided = list.threads.find((t) => t.thread === a)!;
    expect(decided).toMatchObject({ status: "resolved", state: "detached", shape: "replace", decision: { kind: "accept", shape: "replace" } });
    expect(list.threads.find((t) => t.thread === b)).toMatchObject({ status: "open", decision: null, suggestion: { kind: "insert" } });

    const again = await run(sb, ["suggest", "accept", "plans/Budget.md", "--thread", a, "--actor", "Tomas Lind"]);
    expect(again.code).toBe(1);
    expect(again.stderr).toContain("[already_decided]");
  });

  it("rejects an insertion, restoring the text byte for byte", async () => {
    sb = sandbox({ "plans/Budget.md": BUDGET });
    const t = await suggest(["--after", "the north office", "--insert", " and the harbour office"]);
    const r = await run(sb, ["suggest", "reject", "plans/Budget.md", "--thread", t, "--actor", "Priya Raman", "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ thread: t, status: "resolved", documentChanged: true, shape: "insert" });
    expect(sb.read("plans/Budget.md")).toBe(BUDGET);
    expect(threadLines(sb).map((l) => l.kind)).toEqual(["anchor", "reject", "resolve"]);
  });

  it("refuses to accept a comment", async () => {
    sb = sandbox({ "plans/Budget.md": BUDGET });
    const t = (await run(sb, ["comments", "add", "plans/Budget.md", "--quote", "14 May", "--body", "Sure?", "--actor", "A"])).stdout.trim();
    const r = await run(sb, ["suggest", "accept", "plans/Budget.md", "--thread", t, "--actor", "A"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[not_a_suggestion]");
  });
});

describe("suggest add on a line's opening syntax (spec 5, rule 11)", () => {
  const BLOCKS = "# Launch week\n\n> Orders close at noon.\n\n- Bread\n- Rolls\n\n- [ ] Order flour\n";
  const G = "&#8288;";
  const rep = (t: string, old: string, now: string): string => `<!--mica:s-:${t}-->${old}<!--/mica:s:${t}--><!--mica:s+:${t}-->${now}<!--/mica:s:${t}-->`;

  async function add(args: string[]): Promise<string> {
    const r = await run(sb, ["suggest", "add", "plans/Launch.md", ...args, "--actor", "Priya Raman", "--via", "desk-agent"]);
    expect(r.code, r.stderr).toBe(0);
    return r.stdout.trim();
  }

  it("suggests only the content when old and new text open with the same syntax", async () => {
    sb = sandbox({ "plans/Launch.md": BLOCKS });
    const h = await add(["--quote", "# Launch week", "--with", "# Launch day"]);
    const q = await add(["--quote", "> Orders close at noon.", "--with", "> Orders close at one."]);
    const b = await add(["--quote", "- Bread\n", "--with", "- Buns\n"]);
    const k = await add(["--quote", "- [ ] Order flour", "--with", "- [ ] Order rye flour"]);
    const doc = sb.read("plans/Launch.md");
    expect(doc).toBe(
      `# ${rep(h, "Launch week", "Launch day")}\n\n> ${G}${rep(q, "Orders close at noon.", "Orders close at one.")}\n\n- ${G}${rep(b, "Bread", "Buns")}\n- Rolls\n\n- [ ] ${rep(k, "Order flour", "Order rye flour")}\n`,
    );
    expect(threadLines(sb).filter((l) => l.kind === "anchor").map((l) => l.quote)).toEqual(["Launch week", "Orders close at noon.", "Bread", "Order flour"]);
    for (const t of [h, q, b, k]) expect((await run(sb, ["suggest", "accept", "plans/Launch.md", "--thread", t, "--actor", "Priya Raman"])).code).toBe(0);
    expect(sb.read("plans/Launch.md")).toBe("# Launch day\n\n> Orders close at one.\n\n- Buns\n- Rolls\n\n- [ ] Order rye flour\n");
  });

  it("writes an edit that changes the syntax itself as given, and reject restores the text", async () => {
    sb = sandbox({ "plans/Launch.md": BLOCKS });
    const t = await add(["--quote", "# Launch week", "--with", "## Launch week"]);
    expect(sb.read("plans/Launch.md")).toBe(BLOCKS.replace("# Launch week", `${G}${rep(t, "# Launch week", "## Launch week")}`));
    expect((await run(sb, ["suggest", "reject", "plans/Launch.md", "--thread", t, "--actor", "Priya Raman"])).code).toBe(0);
    expect(sb.read("plans/Launch.md")).toBe(BLOCKS);
  });

  it("leaves nothing for repair to add", async () => {
    sb = sandbox({ "plans/Launch.md": BLOCKS });
    await add(["--quote", "- Rolls", "--with", "- Rolls with seeds"]);
    const r = await run(sb, ["repair", "plans/Launch.md", "--actor", "Priya Raman", "--json"]);
    expect(JSON.parse(r.stdout)).toMatchObject({ guardsAdded: 0, documentChanged: false });
  });
});

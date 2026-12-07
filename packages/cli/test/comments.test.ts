// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it } from "vitest";
import { memoryStore } from "@aquamark/core/threads";
import type { FileStore } from "@aquamark/core";
import * as ops from "../src/ops/index.js";
import { run, sandbox, spawnCli, threadLines, type Sandbox } from "./helpers.js";

const LAUNCH = "# Launch\n\nThe launch moves to the second week of May.\n\n## Venue\n\nThe hall holds 200. The hall has a stage.\n";

let sb: Sandbox;
afterEach(() => sb?.cleanup());

describe("comments", () => {
  it("adds a comment, prints the token and writes markers, a manifest and two lines", async () => {
    sb = sandbox({ "notes/Launch.md": LAUNCH });
    const r = await run(sb, ["comments", "add", "notes/Launch.md", "--quote", "the second week of May", "--body", "Is the venue booked?", "--actor", "Ines Okafor", "--via", "desk-agent"]);
    expect(r.code).toBe(0);
    const token = r.stdout.trim();
    expect(token).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(sb.read("notes/Launch.md")).toBe(
      `# Launch\n\nThe launch moves to <!--mica:c:${token}-->the second week of May<!--/mica:c:${token}-->.\n\n## Venue\n\nThe hall holds 200. The hall has a stage.\n`,
    );
    const lines = threadLines(sb);
    expect(lines.map((l) => l.kind)).toEqual(["anchor", "comment"]);
    expect(lines[0]).toMatchObject({ thread: token, quote: "the second week of May", heading: "Launch", shape: "comment" });
    expect(lines[1]).toMatchObject({ thread: token, body: "Is the venue booked?", actor: { name: "Ines Okafor", via: "desk-agent" } });
    const manifest = Object.entries(sb.files()).find(([p]) => p.endsWith("manifest.json"));
    expect(JSON.parse(manifest![1])).toMatchObject({ aquamark: "0.1", document: "Launch.md" });
  });

  it("selects the n-th occurrence and records the heading above it", async () => {
    sb = sandbox({ "notes/Launch.md": LAUNCH });
    const r = await run(sb, ["comments", "add", "notes/Launch.md", "--quote", "The hall", "--occurrence", "2", "--body", "Which stage?", "--actor", "Ines Okafor"]);
    expect(r.code).toBe(0);
    const t = r.stdout.trim();
    expect(sb.read("notes/Launch.md")).toContain(`The hall holds 200. <!--mica:c:${t}-->The hall<!--/mica:c:${t}--> has a stage.`);
    expect(threadLines(sb)[0]).toMatchObject({ heading: "Venue" });
  });

  it("refuses to write without an actor, with exit 2 and nothing changed", async () => {
    sb = sandbox({ "notes/Launch.md": LAUNCH });
    for (const argv of [
      ["comments", "add", "notes/Launch.md", "--quote", "May", "--body", "x"],
      ["comments", "add", "notes/Launch.md", "--quote", "May", "--body", "x", "--actor", "  ", "--via", "desk-agent"],
      ["comments", "reply", "notes/Launch.md", "--thread", "abcdefghij12", "--body", "x"],
      ["comments", "resolve", "notes/Launch.md", "--thread", "abcdefghij12"],
      ["suggest", "add", "notes/Launch.md", "--quote", "May", "--with", "June"],
      ["suggest", "accept", "notes/Launch.md", "--thread", "abcdefghij12"],
      ["recipes", "approve", "notes/Launch.md"],
      ["convert", "notes/Launch.md", "--from", "critic"],
      ["convert", "notes/Launch.md", "--to", "critic", "--output", "notes/Out.md"],
    ]) {
      const r = await run(sb, argv);
      expect(r.code, argv.join(" ")).toBe(2);
      expect(r.stderr).toContain("[actor_required]");
    }
    expect(sb.files()).toEqual({ "notes/Launch.md": LAUNCH });
  });

  it("refuses a quote that is not there, or an occurrence past the last, without content in the message", async () => {
    sb = sandbox({ "notes/Launch.md": LAUNCH });
    let r = await run(sb, ["comments", "add", "notes/Launch.md", "--quote", "secret phrase", "--body", "x", "--actor", "A"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[quote_not_found]");
    expect(r.stderr).not.toContain("secret phrase");
    r = await run(sb, ["comments", "add", "notes/Launch.md", "--quote", "The hall", "--occurrence", "3", "--body", "x", "--actor", "A"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[occurrence_not_found]");
    r = await run(sb, ["comments", "add", "notes/Launch.md", "--quote", "The hall", "--occurrence", "zero", "--body", "x", "--actor", "A"]);
    expect(r.code).toBe(2);
    expect(sb.files()).toEqual({ "notes/Launch.md": LAUNCH });
  });

  it("replies, resolves and reopens, and lists open or all threads", async () => {
    sb = sandbox({ "notes/Launch.md": LAUNCH });
    const t = (await run(sb, ["comments", "add", "notes/Launch.md", "--quote", "May", "--body", "Firm?", "--actor", "Ines Okafor"])).stdout.trim();
    expect((await run(sb, ["comments", "reply", "notes/Launch.md", "--thread", t, "--body", "-", "--actor", "Tomas Lind", "--via", "desk-agent"], "Yes, firm.\n")).code).toBe(0);
    expect((await run(sb, ["comments", "resolve", "notes/Launch.md", "--thread", t, "--actor", "Tomas Lind"])).stdout).toBe(`${t} resolved\n`);
    // A second resolve changes nothing.
    expect((await run(sb, ["comments", "resolve", "notes/Launch.md", "--thread", t, "--actor", "Tomas Lind"])).stdout).toBe(`${t} already resolved\n`);

    let list = JSON.parse((await run(sb, ["comments", "list", "notes/Launch.md", "--json"])).stdout) as ops.ListResult;
    expect(list.threads).toEqual([]);
    list = JSON.parse((await run(sb, ["comments", "list", "notes/Launch.md", "--all", "--json"])).stdout) as ops.ListResult;
    expect(list.threads).toHaveLength(1);
    expect(list.threads[0]).toMatchObject({ thread: t, status: "resolved", state: "anchored", shape: "comment", text: "May" });
    expect(list.threads[0]!.comments.map((c) => [c.actor, c.body])).toEqual([
      [{ name: "Ines Okafor" }, "Firm?"],
      [{ name: "Tomas Lind", via: "desk-agent" }, "Yes, firm."],
    ]);

    expect((await run(sb, ["comments", "reopen", "notes/Launch.md", "--thread", t, "--actor", "Ines Okafor"])).code).toBe(0);
    list = JSON.parse((await run(sb, ["comments", "list", "notes/Launch.md", "--json"])).stdout) as ops.ListResult;
    expect(list.threads.map((x) => x.status)).toEqual(["open"]);
    expect(threadLines(sb).map((l) => l.kind)).toEqual(["anchor", "comment", "comment", "resolve", "reopen"]);

    const text = await run(sb, ["comments", "list", "notes/Launch.md"]);
    expect(text.stdout).toContain(`${t}  open  anchored  comment`);
    expect(text.stdout).toContain("Tomas Lind (via desk-agent)");
  });

  it("lists a detached thread and a thread known only from markers", async () => {
    const lines =
      '{"id":"a1b2c3d4e5f6","thread":"Gone0Thread1","kind":"anchor","ts":"2026-11-01T10:00:00Z","actor":{"name":"Ola Brandt"},"quote":"old","heading":"","shape":"comment"}\n' +
      '{"id":"a1b2c3d4e5f7","thread":"Gone0Thread1","kind":"comment","ts":"2026-11-01T10:00:00Z","actor":{"name":"Ola Brandt"},"body":"Was here."}\n' +
      "not json\n";
    sb = sandbox({
      "d/Doc.md": "Hello <!--mica:c:Only0Marker-->world<!--/mica:c:Only0Marker-->.\n",
      "d/.mica/k1/manifest.json": '{"aquamark":"0.1","key":"k1","document":"Doc.md"}\n',
      "d/.mica/k1/comments/comments.jsonl": lines,
    });
    const r = await run(sb, ["comments", "list", "d/Doc.md", "--json"]);
    const list = JSON.parse(r.stdout) as ops.ListResult;
    expect(list.skipped).toBe(1);
    expect(list.sidecar).toBe("d/.mica/k1");
    expect(list.threads.map((t) => [t.thread, t.state, t.shape])).toEqual([
      ["Gone0Thread1", "detached", "comment"],
      ["Only0Marker", "anchored", "comment"],
    ]);
  });

  it("refuses a reply to a thread that does not exist, and an unknown thread token shape", async () => {
    sb = sandbox({ "notes/Launch.md": LAUNCH });
    let r = await run(sb, ["comments", "reply", "notes/Launch.md", "--thread", "abcdefghij12", "--body", "x", "--actor", "A"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[thread_not_found]");
    r = await run(sb, ["comments", "reply", "notes/Launch.md", "--thread", "no", "--body", "x", "--actor", "A"]);
    expect(r.code).toBe(2);
    expect(sb.files()).toEqual({ "notes/Launch.md": LAUNCH });
  });

  it("refuses an agent's reply while another actor's claim is live", async () => {
    const now = new Date();
    const ts = new Date(now.getTime() - 60_000).toISOString();
    sb = sandbox({
      "d/Doc.md": "Hi <!--mica:c:Claimed0001-->there<!--/mica:c:Claimed0001-->.\n",
      "d/.mica/k1/manifest.json": '{"aquamark":"0.1","key":"k1","document":"Doc.md"}\n',
      "d/.mica/k1/comments/comments.jsonl":
        `{"id":"c1c1c1c1c1c1","thread":"Claimed0001","kind":"comment","ts":"${ts}","actor":{"name":"Ola Brandt"},"body":"@agent please answer"}\n` +
        `{"id":"c2c2c2c2c2c2","thread":"Claimed0001","kind":"claim","ts":"${ts}","actor":{"name":"Noor Haddad","via":"other-agent"},"of":"c1c1c1c1c1c1","ttl_s":1800}\n`,
    });
    let r = await run(sb, ["comments", "reply", "d/Doc.md", "--thread", "Claimed0001", "--body", "Done.", "--actor", "Ines Okafor", "--via", "desk-agent"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[claimed]");
    // A person writing for themselves is not held back by an agent's claim.
    r = await run(sb, ["comments", "reply", "d/Doc.md", "--thread", "Claimed0001", "--body", "Done.", "--actor", "Ines Okafor"]);
    expect(r.code).toBe(0);
  });

  it("refuses while two sidecars qualify", async () => {
    const manifest = (k: string): string => `{"aquamark":"0.1","key":"${k}","document":"Doc.md"}\n`;
    sb = sandbox({ "d/Doc.md": "Text.\n", "d/.mica/k1/manifest.json": manifest("k1"), "d/.mica/k2/manifest.json": manifest("k2") });
    const r = await run(sb, ["comments", "add", "d/Doc.md", "--quote", "Text", "--body", "x", "--actor", "A"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[ambiguous_sidecar]");
    expect(sb.read("d/Doc.md")).toBe("Text.\n");
  });

  it("refuses a path outside the root", async () => {
    sb = sandbox({ "notes/Launch.md": LAUNCH });
    const r = await run(sb, ["comments", "list", "../elsewhere.md"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[outside]");
  });

  it("takes --root, resolving paths from the current directory", async () => {
    sb = sandbox({ "notes/Launch.md": LAUNCH });
    const r = await run(sb, ["comments", "list", "notes/Launch.md", "--root", "notes", "--json"]);
    expect(r.code).toBe(0);
    expect((JSON.parse(r.stdout) as ops.ListResult).doc).toBe("Launch.md");
  });

  it("two actors write to one thread from two separate processes", async () => {
    sb = sandbox({ "notes/Launch.md": LAUNCH });
    const add = await spawnCli(sb, ["comments", "add", "notes/Launch.md", "--quote", "May", "--body", "Is May firm?", "--actor", "Ines Okafor", "--via", "desk-agent"]);
    expect(add.code).toBe(0);
    const t = add.stdout.trim();
    const [a, b] = await Promise.all([
      spawnCli(sb, ["comments", "reply", "notes/Launch.md", "--thread", t, "--body", "-", "--actor", "Tomas Lind"], "Yes.\n"),
      spawnCli(sb, ["comments", "reply", "notes/Launch.md", "--thread", t, "--body", "Agreed.", "--actor", "Priya Raman", "--via", "review-agent"]),
    ]);
    expect([a.code, b.code]).toEqual([0, 0]);
    const lines = threadLines(sb);
    expect(lines).toHaveLength(4);
    expect(new Set(lines.map((l) => l.id)).size).toBe(4);
    const replies = lines.filter((l) => l.kind === "comment").slice(1);
    expect(replies.map((l) => (l.actor as { name: string }).name).sort()).toEqual(["Priya Raman", "Tomas Lind"]);
    const list = JSON.parse((await spawnCli(sb, ["comments", "list", "notes/Launch.md", "--json"])).stdout) as ops.ListResult;
    expect(list.threads[0]!.comments).toHaveLength(3);
  });
});

describe("stale documents (spec 8.5)", () => {
  /** A store whose document changes after its first read, as another writer would change it. */
  function racing(files: Record<string, string>, doc: string, change: (text: string) => string): FileStore {
    const inner = memoryStore(files);
    let reads = 0;
    return {
      ...inner,
      async readText(p) {
        const text = await inner.readText(p);
        if (p === doc && text !== null && ++reads === 1) await inner.writeText(p, change(text));
        return text;
      },
    };
  }

  it("guards a comment on the first words of a paragraph and keeps the guard out of its quote", async () => {
    sb = sandbox({ "notes/Launch.md": LAUNCH });
    const r = await run(sb, ["comments", "add", "notes/Launch.md", "--quote", "The hall holds", "--body", "Seated?", "--actor", "Ines Okafor"]);
    expect(r.code).toBe(0);
    const t = r.stdout.trim();
    expect(sb.read("notes/Launch.md")).toBe(LAUNCH.replace("The hall holds", `&#8288;<!--mica:c:${t}-->The hall holds<!--/mica:c:${t}-->`));
    expect(threadLines(sb)[0]).toMatchObject({ kind: "anchor", quote: "The hall holds", shape: "comment" });
    // The guard belongs to the marker: a quote that would cut it is not found there.
    const cut = await run(sb, ["comments", "add", "notes/Launch.md", "--quote", "8288;", "--body", "x", "--actor", "Ines Okafor"]);
    expect(cut.code).toBe(1);
    expect(cut.stderr).toContain("[quote_not_found]");
  });

  it("refuses to add a comment when the document changed after planning", async () => {
    const store = racing({ "a.md": "One two three.\n" }, "a.md", (t) => t + "Added by someone else.\n");
    const ws: ops.Workspace = { root: "/nowhere", store };
    await expect(ops.addComment(ws, { doc: "a.md", quote: "two", body: "x", actor: { name: "A" } })).rejects.toMatchObject({ code: "stale_document" });
    expect(await store.readText("a.md")).toBe("One two three.\nAdded by someone else.\n");
    expect(await store.list(".mica")).toBeNull();
  });

  it("refuses to accept a suggestion when the document changed after planning", async () => {
    const doc = "Due <!--mica:s-:Sugg000001-->14<!--/mica:s:Sugg000001--><!--mica:s+:Sugg000001-->21<!--/mica:s:Sugg000001--> May.\n";
    const store = racing({ "a.md": doc }, "a.md", (t) => t.replace("May", "June"));
    const ws: ops.Workspace = { root: "/nowhere", store };
    await expect(ops.acceptSuggestion(ws, { doc: "a.md", thread: "Sugg000001", actor: { name: "A" } })).rejects.toMatchObject({ code: "stale_document" });
    expect(await store.readText("a.md")).toBe(doc.replace("May", "June"));
  });
});

describe("comments add on a line's opening syntax (spec 5, rule 11)", () => {
  const BLOCKS =
    "# Launch week\n\n> Orders close at noon.\n>\n> > Rolls sell out by nine.\n\n- Bread\n  - Rolls with seeds\n1. Mix the dough.\n\n- [ ] Order flour\n";
  const G = "&#8288;";
  const cases: [string, string, (t: string) => string][] = [
    ["# Launch week", "Launch week", (t) => `# <!--mica:c:${t}-->Launch week<!--/mica:c:${t}-->`],
    ["> Orders close", "Orders close", (t) => `> ${G}<!--mica:c:${t}-->Orders close<!--/mica:c:${t}-->`],
    ["> > Rolls sell out", "Rolls sell out", (t) => `> > ${G}<!--mica:c:${t}-->Rolls sell out<!--/mica:c:${t}-->`],
    ["- Bread", "Bread", (t) => `- ${G}<!--mica:c:${t}-->Bread<!--/mica:c:${t}-->`],
    ["  - Rolls with seeds", "Rolls with seeds", (t) => `  - ${G}<!--mica:c:${t}-->Rolls with seeds<!--/mica:c:${t}-->`],
    ["1. Mix", "Mix", (t) => `1. ${G}<!--mica:c:${t}-->Mix<!--/mica:c:${t}-->`],
    ["- [ ] Order flour", "Order flour", (t) => `- [ ] <!--mica:c:${t}-->Order flour<!--/mica:c:${t}-->`],
  ];
  for (const [quote, inner, written] of cases) {
    it(`keeps the syntax of "${quote}" outside its markers and records "${inner}"`, async () => {
      sb = sandbox({ "notes/Launch.md": BLOCKS });
      const r = await run(sb, ["comments", "add", "notes/Launch.md", "--quote", quote, "--body", "Check this.", "--actor", "Ines Okafor"]);
      expect(r.code, r.stderr).toBe(0);
      const t = r.stdout.trim();
      expect(sb.read("notes/Launch.md")).toBe(BLOCKS.replace(quote, written(t)));
      expect(threadLines(sb)[0]).toMatchObject({ kind: "anchor", quote: inner, shape: "comment" });
      const repaired = await run(sb, ["repair", "notes/Launch.md", "--actor", "Ines Okafor", "--json"]);
      expect(JSON.parse(repaired.stdout)).toMatchObject({ guardsAdded: 0, documentChanged: false });
    });
  }

  it("ends a range across two blocks at the end of the content before the next line's syntax", async () => {
    sb = sandbox({ "notes/Launch.md": BLOCKS });
    const r = await run(sb, ["comments", "add", "notes/Launch.md", "--quote", "# Launch week\n\n>", "--body", "Both?", "--actor", "Ines Okafor"]);
    expect(r.code, r.stderr).toBe(0);
    const t = r.stdout.trim();
    expect(sb.read("notes/Launch.md")).toBe(BLOCKS.replace("# Launch week", `# <!--mica:c:${t}-->Launch week<!--/mica:c:${t}-->`));
    expect(threadLines(sb)[0]).toMatchObject({ quote: "Launch week", shape: "comment" });
  });

  it("writes a point comment for a quote of nothing but a list marker", async () => {
    sb = sandbox({ "notes/Launch.md": BLOCKS });
    const r = await run(sb, ["comments", "add", "notes/Launch.md", "--quote", "- ", "--body", "Add one here?", "--actor", "Ines Okafor", "--json"]);
    expect(r.code, r.stderr).toBe(0);
    const out = JSON.parse(r.stdout) as ops.WriteResult;
    expect(out.shape).toBe("point");
    expect(sb.read("notes/Launch.md")).toBe(BLOCKS.replace("- Bread", `- ${G}<!--mica:c:${out.thread}--><!--/mica:c:${out.thread}-->Bread`));
  });
});

// SPDX-License-Identifier: MIT
/** Conflict copies of comments.jsonl (spec 8.3): reads show the merge, and the next write appends the missing lines first. */
import { afterEach, describe, expect, it } from "vitest";
import { run, sandbox, type Sandbox } from "./helpers.js";

const TOKEN = "Hall0token01";
const DOC = `# Fair\n\nThe fair opens in <!--mica:c:${TOKEN}-->April<!--/mica:c:${TOKEN}-->.\n`;
const KEY = "k3J9qzPl2Xa1";
const DIR = `notes/.mica/${KEY}/comments`;
const MAIN = `${DIR}/comments.jsonl`;
const COPY = `${DIR}/comments (copy 2).jsonl`;
const MANIFEST = JSON.stringify({ aquamark: "0.1", key: KEY, document: "Fair.md" }, null, 2) + "\n";

function line(id: string, kind: string, ts: string, name: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ id, thread: TOKEN, kind, ts, actor: { name }, ...extra });
}

// Both copies share the anchor and the first comment. This machine wrote C; the other wrote E (earlier) and D.
const A = line("aaaaaaaaaa01", "anchor", "2026-11-01T10:00:00Z", "Ines Okafor", { quote: "April", heading: "Fair", shape: "comment" });
const B = line("bbbbbbbbbb02", "comment", "2026-11-01T10:00:01Z", "Ines Okafor", { body: "Which week?" });
const C = line("cccccccccc03", "comment", "2026-11-01T10:00:05Z", "Tomas Reyes", { body: "The second." });
const E = line("eeeeeeeeee04", "comment", "2026-11-01T10:00:03Z", "Noor Haddad", { body: "The first?" });
const D = line("dddddddddd05", "resolve", "2026-11-01T10:00:06Z", "Noor Haddad");
const NO_ID = JSON.stringify({ thread: TOKEN, kind: "comment", ts: "2026-11-01T10:00:07Z", actor: { name: "Noor Haddad" }, body: "Lost." });
const BAD_TS = line("ffffffffff06", "comment", "yesterday", "Noor Haddad", { body: "Lost too." });
const joined = (lines: string[]): string => lines.map((l) => l + "\n").join("");

const MAIN_TEXT = joined([A, B, C]);
const COPY_TEXT = joined([A, B, E, D, NO_ID, BAD_TS]);
const ACTOR = ["--actor", "Ines Okafor"];

let sb: Sandbox;
afterEach(() => sb?.cleanup());

function fixture(): Sandbox {
  return sandbox({ "notes/Fair.md": DOC, [`notes/.mica/${KEY}/manifest.json`]: MANIFEST, [MAIN]: MAIN_TEXT, [COPY]: COPY_TEXT });
}

function ids(text: string): string[] {
  return text
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => (JSON.parse(l) as { id?: string }).id ?? "");
}

describe("conflict copies (spec 8.3)", () => {
  it("comments list shows the merge and writes nothing", async () => {
    sb = fixture();
    const before = sb.files();
    const r = await run(sb, ["comments", "list", "notes/Fair.md", "--all", "--json"]);
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout) as { threads: { thread: string; status: string; comments: { id: string }[] }[] };
    expect(out.threads).toHaveLength(1);
    expect(out.threads[0]!.status).toBe("resolved");
    // The merge orders lines by ts; a line whose ts is not a valid time comes after the rest (core's mergeCopies).
    expect(out.threads[0]!.comments.map((c) => c.id)).toEqual(["bbbbbbbbbb02", "eeeeeeeeee04", "cccccccccc03", "ffffffffff06"]);
    // Resolved in the other copy: not among the open threads.
    const open = JSON.parse((await run(sb, ["comments", "list", "notes/Fair.md", "--json"])).stdout) as { threads: unknown[] };
    expect(open.threads).toEqual([]);
    expect(sb.files()).toEqual(before);
  });

  it("the next write appends the copy's missing lines byte for byte, in merge order, before its own", async () => {
    sb = fixture();
    const r = await run(sb, ["comments", "reopen", "notes/Fair.md", "--thread", TOKEN, ...ACTOR, "--json"]);
    expect(r.code).toBe(0);
    const written = JSON.parse(r.stdout) as { lines: string[]; status: string };
    expect(written.status).toBe("open");
    const text = sb.read(MAIN);
    // Existing lines never move; E and D follow in ts order; lines without an id or a valid ts are dropped.
    expect(text.startsWith(MAIN_TEXT + joined([E, D]))).toBe(true);
    expect(ids(text)).toEqual(["aaaaaaaaaa01", "bbbbbbbbbb02", "cccccccccc03", "eeeeeeeeee04", "dddddddddd05", ...written.lines]);
    expect(sb.read(COPY)).toBe(COPY_TEXT);

    // A second write merges nothing more.
    const again = await run(sb, ["comments", "reply", "notes/Fair.md", "--thread", TOKEN, "--body", "Agreed.", ...ACTOR]);
    expect(again.code).toBe(0);
    expect(ids(sb.read(MAIN))).toHaveLength(7);
  });

  it("a write that changes nothing else still merges first", async () => {
    sb = fixture();
    // The thread is resolved in the merge, so resolving writes no line of its own.
    const r = await run(sb, ["comments", "resolve", "notes/Fair.md", "--thread", TOKEN, ...ACTOR, "--json"]);
    expect(r.code).toBe(0);
    expect((JSON.parse(r.stdout) as { lines: string[] }).lines).toEqual([]);
    expect(sb.read(MAIN)).toBe(MAIN_TEXT + joined([E, D]));
  });

  it("a claim can name a comment only the copy holds, and merges before the claim line", async () => {
    sb = fixture();
    const r = await run(sb, ["comments", "claim", "notes/Fair.md", "--comment", "eeeeeeeeee04", "--actor", "Tomas Reyes", "--via", "desk-agent", "--json"]);
    expect(r.code).toBe(0);
    const out = JSON.parse(r.stdout) as { claim: string; holder: boolean };
    expect(out.holder).toBe(true);
    expect(ids(sb.read(MAIN))).toEqual(["aaaaaaaaaa01", "bbbbbbbbbb02", "cccccccccc03", "eeeeeeeeee04", "dddddddddd05", out.claim]);
  });

  it("a new comment merges first and does not reuse a token only the copy knows", async () => {
    sb = fixture();
    const r = await run(sb, ["comments", "add", "notes/Fair.md", "--quote", "fair", "--body", "Which one?", ...ACTOR]);
    expect(r.code).toBe(0);
    expect(r.stdout.trim()).not.toBe(TOKEN);
    expect(sb.read(MAIN).startsWith(MAIN_TEXT + joined([E, D]))).toBe(true);
  });

  it("converting from CriticMarkup in place merges before the new threads' lines", async () => {
    sb = fixture();
    sb.write("notes/Fair.md", DOC.replace(".\n", ". Bring {++hats++}.\n"));
    const r = await run(sb, ["convert", "notes/Fair.md", "--from", "criticmarkup", ...ACTOR, "--json"]);
    expect(r.code).toBe(0);
    const text = sb.read(MAIN);
    expect(text.startsWith(MAIN_TEXT + joined([E, D]))).toBe(true);
    expect(ids(text)).toHaveLength(6);
  });

  it("convert to CriticMarkup shows the copy's comments and writes nothing", async () => {
    sb = fixture();
    const before = sb.files();
    const r = await run(sb, ["convert", "notes/Fair.md", "--to", "criticmarkup"]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("The first?");
    expect(sb.files()).toEqual(before);
  });
});

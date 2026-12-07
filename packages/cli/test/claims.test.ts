// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it } from "vitest";
import { memoryStore } from "@aquamark/core/threads";
import * as ops from "../src/ops/index.js";
import { run, sandbox, threadLines, type Sandbox } from "./helpers.js";

const DOC = "Hi <!--mica:c:Claimed0001-->there<!--/mica:c:Claimed0001-->.\n";
const MANIFEST = '{"aquamark":"0.1","key":"k1","document":"Doc.md"}\n';
const QUESTION = (ts: string): string =>
  `{"id":"c1c1c1c1c1c1","thread":"Claimed0001","kind":"comment","ts":"${ts}","actor":{"name":"Ola Brandt"},"body":"Agents, please answer."}\n`;

const TOM = ["--actor", "Tomas Brekke", "--via", "review-agent"];
const IDA = ["--actor", "Ida Okafor", "--via", "desk-agent"];

let sb: Sandbox;
afterEach(() => sb?.cleanup());

function tree(extra = ""): Sandbox {
  const ts = new Date(Date.now() - 60_000).toISOString();
  return sandbox({ "d/Doc.md": DOC, "d/.mica/k1/manifest.json": MANIFEST, "d/.mica/k1/comments/comments.jsonl": QUESTION(ts) + extra });
}

describe("comments claim and release", () => {
  it("claims a comment, reads the file back and reports the holder", async () => {
    sb = tree();
    let r = await run(sb, ["comments", "claim", "d/Doc.md", "--comment", "c1c1c1c1c1c1", ...TOM]);
    expect(r.code).toBe(0);
    const [tomClaim, word] = r.stdout.trim().split(" ");
    expect(word).toBe("holder");
    const lines = threadLines(sb);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toMatchObject({ id: tomClaim, thread: "Claimed0001", kind: "claim", of: "c1c1c1c1c1c1", ttl_s: 1800, actor: { name: "Tomas Brekke", via: "review-agent" } });

    // A second agent's claim is written too, but the earliest one holds.
    r = await run(sb, ["comments", "claim", "d/Doc.md", "--comment", "c1c1c1c1c1c1", "--ttl", "60", ...IDA, "--json"]);
    expect(r.code).toBe(0);
    const second = JSON.parse(r.stdout) as ops.ClaimResult;
    expect(second).toMatchObject({ comment: "c1c1c1c1c1c1", ttl_s: 60, holder: false, heldBy: { claim: tomClaim, actor: { name: "Tomas Brekke", via: "review-agent" } } });
    expect(second.lines).toEqual([second.claim]);
    expect(threadLines(sb)[2]).toMatchObject({ kind: "claim", ttl_s: 60 });

    // The list shows each comment's holder and when the claim ends.
    const list = JSON.parse((await run(sb, ["comments", "list", "d/Doc.md", "--json"])).stdout) as ops.ListResult;
    const c = list.threads[0]!.comments[0]!;
    expect(c.holder).toEqual({ claim: tomClaim, actor: { name: "Tomas Brekke", via: "review-agent" } });
    expect(c.until).toBe(second.heldBy!.until);
    expect(list.threads[0]!.claims.map((k) => k.active)).toEqual([true, true]);
    const text = (await run(sb, ["comments", "list", "d/Doc.md"])).stdout;
    expect(text).toContain(`claimed by Tomas Brekke (via review-agent) until ${c.until}`);

    // Only the holder may reply; its reply ends its claim and hands over to the next one.
    r = await run(sb, ["comments", "reply", "d/Doc.md", "--thread", "Claimed0001", "--body", "Mine.", ...IDA]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[claimed]");
    r = await run(sb, ["comments", "reply", "d/Doc.md", "--thread", "Claimed0001", "--body", "Here it is.", ...TOM]);
    expect(r.code).toBe(0);
    const after = JSON.parse((await run(sb, ["comments", "list", "d/Doc.md", "--json"])).stdout) as ops.ListResult;
    expect(after.threads[0]!.comments[0]!.holder?.claim).toBe(second.claim);
    r = await run(sb, ["comments", "reply", "d/Doc.md", "--thread", "Claimed0001", "--body", "Me too.", ...TOM]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[claimed]");
  });

  it("prints not_holder when an earlier claim holds", async () => {
    const ts = new Date(Date.now() - 30_000).toISOString();
    sb = tree(`{"id":"k0k0k0k0k0k0","thread":"Claimed0001","kind":"claim","ts":"${ts}","actor":{"name":"Noor Haddad","via":"other-agent"},"of":"c1c1c1c1c1c1","ttl_s":1800}\n`);
    const r = await run(sb, ["comments", "claim", "d/Doc.md", "--comment", "c1c1c1c1c1c1", ...TOM]);
    expect(r.code).toBe(0);
    expect(r.stdout).toMatch(/^[A-Za-z0-9_-]{12} not_holder\n$/);
  });

  it("releases a claim for its own actor only, and once", async () => {
    sb = tree();
    const claim = (await run(sb, ["comments", "claim", "d/Doc.md", "--comment", "c1c1c1c1c1c1", ...TOM])).stdout.split(" ")[0]!;
    let r = await run(sb, ["comments", "release", "d/Doc.md", "--claim", claim, ...IDA]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[not_claimant]");
    r = await run(sb, ["comments", "release", "d/Doc.md", "--claim", claim, "--actor", "Tomas Brekke", "--via", "other-agent"]);
    expect(r.stderr).toContain("[not_claimant]");
    r = await run(sb, ["comments", "release", "d/Doc.md", "--claim", claim, ...TOM]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe(`${claim} released\n`);
    expect(threadLines(sb)[2]).toMatchObject({ kind: "release", of: claim, actor: { name: "Tomas Brekke", via: "review-agent" } });
    r = await run(sb, ["comments", "release", "d/Doc.md", "--claim", claim, ...TOM, "--json"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toMatchObject({ claim, released: false, lines: [] });
    expect(threadLines(sb)).toHaveLength(3);
    // With the claim released, another agent may reply.
    r = await run(sb, ["comments", "reply", "d/Doc.md", "--thread", "Claimed0001", "--body", "Here.", ...IDA]);
    expect(r.code).toBe(0);
  });

  it("refuses without --via, without --actor, with a bad --ttl, and for an unknown id", async () => {
    sb = tree();
    const before = sb.files();
    const usage: [string[], string][] = [
      [["comments", "claim", "d/Doc.md", "--comment", "c1c1c1c1c1c1", "--actor", "Tomas Brekke"], "[via_required]"],
      [["comments", "claim", "d/Doc.md", "--comment", "c1c1c1c1c1c1", "--via", "review-agent"], "[actor_required]"],
      [["comments", "release", "d/Doc.md", "--claim", "k1k1k1k1k1k1", "--actor", "Tomas Brekke"], "[via_required]"],
      [["comments", "claim", "d/Doc.md", "--comment", "c1c1c1c1c1c1", "--ttl", "0", ...TOM], "[usage]"],
      [["comments", "claim", "d/Doc.md", "--comment", "c1c1c1c1c1c1", "--ttl", "86401", ...TOM], "[usage]"],
      [["comments", "claim", "d/Doc.md", "--comment", "c1c1c1c1c1c1", "--ttl", "1.5", ...TOM], "[usage]"],
      [["comments", "claim", "d/Doc.md", ...TOM], "[usage]"],
      [["comments", "release", "d/Doc.md", ...TOM], "[usage]"],
    ];
    for (const [argv, code] of usage) {
      const r = await run(sb, argv);
      expect(r.code, argv.join(" ")).toBe(2);
      expect(r.stderr, argv.join(" ")).toContain(code);
    }
    let r = await run(sb, ["comments", "claim", "d/Doc.md", "--comment", "nonexistent0", ...TOM]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[comment_not_found]");
    r = await run(sb, ["comments", "release", "d/Doc.md", "--claim", "nonexistent0", ...TOM]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[claim_not_found]");
    expect(sb.files()).toEqual(before);
    const ok = await run(sb, ["comments", "claim", "d/Doc.md", "--comment", "c1c1c1c1c1c1", "--ttl", "86400", ...TOM, "--json"]);
    expect((JSON.parse(ok.stdout) as ops.ClaimResult).ttl_s).toBe(86400);
  });
});

describe("claims through the library, on a fixed clock", () => {
  const files = (): Record<string, string> => ({
    "Doc.md": DOC,
    ".mica/k1/manifest.json": MANIFEST,
    ".mica/k1/comments/comments.jsonl": QUESTION("2026-03-14T09:00:00Z"),
  });

  it("hands the comment to the next live claim when the holder's claim expires", async () => {
    let clock = new Date("2026-03-14T09:05:00Z");
    const ws: ops.Workspace = { root: "/nowhere", store: memoryStore(files()), now: () => clock };
    const tom = await ops.claimComment(ws, { doc: "Doc.md", comment: "c1c1c1c1c1c1", ttl: 300, actor: { name: "Tomas Brekke", via: "review-agent" } });
    expect(tom).toMatchObject({ holder: true, heldBy: { claim: tom.claim, until: "2026-03-14T09:10:00Z" } });
    clock = new Date("2026-03-14T09:06:00Z");
    const ida = await ops.claimComment(ws, { doc: "Doc.md", comment: "c1c1c1c1c1c1", actor: { name: "Ida Okafor", via: "desk-agent" } });
    expect(ida).toMatchObject({ holder: false, ttl_s: 1800, heldBy: { claim: tom.claim } });
    clock = new Date("2026-03-14T09:10:00Z");
    const list = await ops.listComments(ws, { doc: "Doc.md" });
    expect(list.threads[0]!.comments[0]).toMatchObject({ holder: { claim: ida.claim }, until: "2026-03-14T09:36:00Z" });
    expect(list.threads[0]!.claims.map((c) => c.active)).toEqual([false, true]);
    // The expired claim has nothing left to release.
    const r = await ops.releaseClaim(ws, { doc: "Doc.md", claim: tom.claim, actor: { name: "Tomas Brekke", via: "review-agent" } });
    expect(r).toMatchObject({ released: false, lines: [] });
    // A person is never held back.
    await expect(ops.replyComment(ws, { doc: "Doc.md", thread: "Claimed0001", body: "I will take it.", actor: { name: "Ola Brandt" } })).resolves.toMatchObject({ lines: [expect.any(String)] });
  });
});

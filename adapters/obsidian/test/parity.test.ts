// SPDX-License-Identifier: MIT
/**
 * Every action writes what the command line writes: the same note bytes and
 * the same thread lines, in the same order. Both run over the same fake file
 * adapter with the same seeded random source and clock, so tokens, ids and
 * times match; only the sidecar key differs, since core mints it with the
 * platform's generator, and it is masked.
 */
import { describe, expect, it } from "vitest";
import * as ops from "@aquamark/cli/ops";
import * as review from "../src/review";
import { vault, type Vault } from "./helpers";

const NOTE = "notes/Plan.md";
const TEXT = [
  "# Spring fair",
  "",
  "The fair opens on the first Saturday of April.",
  "Stalls cost 40 a day.",
  "",
  "## Food",
  "",
  "- Rolls with seeds",
  "- Soup in paper cups",
  "",
].join("\n");
const NAME = "Ines Okafor";

/** Every file, with the sidecar key replaced, so two runs compare. */
function masked(v: Vault): Record<string, string> {
  const snap = v.adapter.snapshot();
  const key = Object.keys(snap)
    .map((p) => /\.mica\/([^/]+)\/manifest\.json$/.exec(p)?.[1])
    .find((k) => k !== undefined);
  const mask = (s: string): string => (key ? s.split(key).join("KEY") : s);
  return Object.fromEntries(Object.entries(snap).map(([p, t]) => [mask(p), mask(t)]));
}

function cliWorkspace(v: Vault): ops.Workspace {
  return { root: "/", store: v.store, now: v.env.now, random: v.env.random };
}

/** The range of the first appearance of `quote`, as the command line's `--quote` finds it here. */
function rangeOf(text: string, quote: string, occurrence = 1): { start: number; end: number } {
  let at = -1;
  for (let i = 0; i < occurrence; i++) at = text.indexOf(quote, at + 1);
  if (at < 0) throw new Error("quote not in fixture");
  return { start: at, end: at + quote.length };
}

async function note(v: Vault): Promise<review.DocumentTarget> {
  return { path: NOTE, text: (await v.store.readText(NOTE)) as string };
}

describe("parity with the command line", () => {
  it("writes the same bytes for comment, reply, resolve, reopen, suggest, accept and reject", async () => {
    const cli = vault({ [NOTE]: TEXT }, NAME, 11);
    const mine = vault({ [NOTE]: TEXT }, NAME, 11);
    const ws = cliWorkspace(cli);
    const actor = { name: NAME };
    const same = (): void => expect(masked(mine)).toEqual(masked(cli));

    // Comment on a range.
    const c1 = await ops.addComment(ws, { doc: NOTE, quote: "first Saturday of April", body: "Is the hall booked?", actor });
    const m1 = await review.addComment(mine.env, await note(mine), rangeOf(TEXT, "first Saturday of April"), "Is the hall booked?");
    expect(m1.thread).toBe(c1.thread);
    expect(m1.lines).toEqual(c1.lines);
    same();

    // Comment on a list item, whose marker needs a guard.
    const t2 = (await cli.store.readText(NOTE)) as string;
    const c2 = await ops.addComment(ws, { doc: NOTE, quote: "Rolls with seeds", body: "Which bakery?", actor });
    const m2 = await review.addComment(mine.env, await note(mine), rangeOf(t2, "Rolls with seeds"), "Which bakery?");
    expect(m2.thread).toBe(c2.thread);
    same();
    expect((await mine.store.readText(NOTE)) as string).toContain(`- &#8288;<!--mica:c:${m2.thread}-->Rolls with seeds`);

    // Reply, resolve, resolve again (no line), reopen.
    await ops.replyComment(ws, { doc: NOTE, thread: c1.thread, body: "Yes, from nine.", actor });
    await review.reply(mine.env, await note(mine), m1.thread, "Yes, from nine.");
    same();
    await ops.resolveThread(ws, { doc: NOTE, thread: c1.thread, actor });
    await review.resolve(mine.env, await note(mine), m1.thread);
    same();
    const again = await review.resolve(mine.env, await note(mine), m1.thread);
    expect(again.lines).toEqual([]);
    await ops.reopenThread(ws, { doc: NOTE, thread: c1.thread, actor });
    await review.reopen(mine.env, await note(mine), m1.thread);
    same();

    // A replacement with a first comment, then accepted.
    let t = (await cli.store.readText(NOTE)) as string;
    const s1 = await ops.addSuggestion(ws, { doc: NOTE, quote: "40", with: "45", body: "Costs went up.", actor });
    const n1 = await review.addSuggestion(mine.env, await note(mine), rangeOf(t, "40"), "45", "Costs went up.");
    expect(n1.shape).toBe("replace");
    same();
    await ops.acceptSuggestion(ws, { doc: NOTE, thread: s1.thread, actor });
    await review.accept(mine.env, await note(mine), n1.thread);
    same();

    // A deletion, then rejected.
    t = (await cli.store.readText(NOTE)) as string;
    const s2 = await ops.addSuggestion(ws, { doc: NOTE, quote: " in paper cups", delete: true, actor });
    const n2 = await review.addSuggestion(mine.env, await note(mine), rangeOf(t, " in paper cups"), "");
    expect(n2.shape).toBe("delete");
    same();
    await ops.rejectSuggestion(ws, { doc: NOTE, thread: s2.thread, actor });
    await review.reject(mine.env, await note(mine), n2.thread);
    same();

    // An insertion after a quote, resolved first and then accepted: no second resolve line.
    t = (await cli.store.readText(NOTE)) as string;
    const s3 = await ops.addSuggestion(ws, { doc: NOTE, after: "Stalls cost 45", insert: " per table", actor });
    const at = rangeOf(t, "Stalls cost 45").end;
    const n3 = await review.addSuggestion(mine.env, await note(mine), { start: at, end: at }, " per table");
    expect(n3.shape).toBe("insert");
    same();
    await ops.resolveThread(ws, { doc: NOTE, thread: s3.thread, actor });
    await review.resolve(mine.env, await note(mine), n3.thread);
    await ops.acceptSuggestion(ws, { doc: NOTE, thread: s3.thread, actor });
    await review.accept(mine.env, await note(mine), n3.thread);
    same();

    // A point comment: an empty range.
    t = (await cli.store.readText(NOTE)) as string;
    const p = rangeOf(t, "## Food").end;
    const c4 = await ops.addComment(ws, { doc: NOTE, quote: "Food", body: "Add drinks?", actor });
    expect(c4.shape).toBe("comment");
    const m4 = await review.addComment(mine.env, await note(mine), { start: p - 4, end: p }, "Add drinks?");
    same();
    expect(m4.shape).toBe("comment");
    const files = masked(mine);
    expect(Object.keys(files)).toEqual(["notes/.mica/KEY/comments/comments.jsonl", "notes/.mica/KEY/manifest.json", NOTE]);
    expect(files["notes/.mica/KEY/comments/comments.jsonl"]?.split("\n").filter(Boolean)).toHaveLength(19);
  });

  it("writes the line sequences the command line writes, per action", async () => {
    const v = vault({ [NOTE]: TEXT });
    const kinds = async (): Promise<string[]> => {
      const text = [...v.adapter.files.entries()].find(([p]) => p.endsWith("comments.jsonl"))?.[1] ?? "";
      return text.split("\n").filter(Boolean).map((l) => (JSON.parse(l) as { kind: string }).kind);
    };
    const c = await review.addComment(v.env, await note(v), rangeOf(TEXT, "Stalls"), "Why so dear?");
    expect(await kinds()).toEqual(["anchor", "comment"]);
    await review.reply(v.env, await note(v), c.thread, "Rent went up.");
    await review.resolve(v.env, await note(v), c.thread);
    await review.reopen(v.env, await note(v), c.thread);
    expect((await kinds()).slice(2)).toEqual(["comment", "resolve", "reopen"]);
    const t = (await v.store.readText(NOTE)) as string;
    const s = await review.addSuggestion(v.env, await note(v), rangeOf(t, "April"), "May");
    expect((await kinds()).slice(5)).toEqual(["anchor"]);
    await review.accept(v.env, await note(v), s.thread);
    expect((await kinds()).slice(6)).toEqual(["accept", "resolve"]);
    const firstLine = ([...v.adapter.files.entries()].find(([p]) => p.endsWith("comments.jsonl"))?.[1] ?? "").split("\n")[0] as string;
    const anchor = JSON.parse(firstLine) as { actor: Record<string, unknown> };
    expect(anchor).toMatchObject({ kind: "anchor", quote: "Stalls", heading: "Spring fair", shape: "comment", actor: { name: "Ines Okafor" } });
    expect(anchor.actor).not.toHaveProperty("via");
  });
});

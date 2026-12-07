// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { AquaMarkError } from "@aquamark/core";
import * as review from "../src/review";
import { commentsOf, linesOf, vault, type Vault } from "./helpers";

const NOTE = "notes/Plan.md";
const TEXT = "# Spring fair\n\nThe fair opens on the first Saturday of April.\n";
const KEY = "k3J9qzPl2Xa1";
const SIDECAR = `notes/.mica/${KEY}`;
const COMMENTS = `${SIDECAR}/comments/comments.jsonl`;
const MANIFEST = `${SIDECAR}/manifest.json`;
const TOKEN = "Vb7RwQe40mTz";
const MARKED = `# Spring fair\n\nThe fair opens on the <!--mica:c:${TOKEN}-->first Saturday<!--/mica:c:${TOKEN}--> of April.\n`;

function line(id: string, kind: string, ts: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ id, thread: TOKEN, kind, ts, actor: { name: "Tomas Reyes" }, ...extra });
}

const A = line("aaaaaaaaaa01", "anchor", "2026-11-01T10:00:00Z", { quote: "first Saturday", heading: "Spring fair", shape: "comment" });
const B = line("bbbbbbbbbb02", "comment", "2026-11-01T10:00:01Z", { body: "Which hall?" });

/** A vault holding the marked note and its sidecar with `lines`. */
function withThread(lines: string[], actor: string | null = "Ines Okafor", extra: Record<string, string> = {}): Vault {
  return vault(
    {
      [NOTE]: MARKED,
      [MANIFEST]: JSON.stringify({ aquamark: "0.1", key: KEY, document: "Plan.md" }, null, 2) + "\n",
      [COMMENTS]: lines.map((l) => l + "\n").join(""),
      ...extra,
    },
    actor,
  );
}

async function note(v: Vault): Promise<review.DocumentTarget> {
  return { path: NOTE, text: (await v.store.readText(NOTE)) as string };
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (err) {
    if (err instanceof AquaMarkError) return err.code;
    throw err;
  }
  return "no error";
}

describe("refusals", () => {
  it("refuses every write without an actor, and changes nothing", async () => {
    for (const actor of [null, "", "   "]) {
      const v = withThread([A, B], actor);
      const before = v.adapter.snapshot();
      const target = await note(v);
      const range = { start: 0, end: 5 };
      expect(await codeOf(review.addComment(v.env, target, range, "Hello"))).toBe("actor_required");
      expect(await codeOf(review.addSuggestion(v.env, target, range, "Fair"))).toBe("actor_required");
      expect(await codeOf(review.reply(v.env, target, TOKEN, "Hello"))).toBe("actor_required");
      expect(await codeOf(review.resolve(v.env, target, TOKEN))).toBe("actor_required");
      expect(await codeOf(review.reopen(v.env, target, TOKEN))).toBe("actor_required");
      expect(await codeOf(review.accept(v.env, target, TOKEN))).toBe("actor_required");
      expect(await codeOf(review.reject(v.env, target, TOKEN))).toBe("actor_required");
      expect(v.adapter.snapshot()).toEqual(before);
      expect(v.edits).toEqual([]);
    }
  });

  it("refuses an .mdx file before reading anything", async () => {
    const v = vault({ "notes/Page.mdx": TEXT });
    const target = { path: "notes/Page.MDX", text: TEXT };
    expect(await codeOf(review.addComment(v.env, target, { start: 2, end: 8 }, "Hi"))).toBe("unsupported_document");
    expect(await codeOf(review.addSuggestion(v.env, target, { start: 2, end: 8 }, "Hi"))).toBe("unsupported_document");
    expect(v.adapter.seen).toEqual([]);
  });

  it("refuses an ambiguous sidecar and writes nothing", async () => {
    const other = "notes/.mica/second-key";
    const v = withThread([A, B], "Ines Okafor", {
      [`${other}/manifest.json`]: JSON.stringify({ aquamark: "0.1", key: "second-key", document: "Plan.md" }),
    });
    const before = v.adapter.snapshot();
    expect(await codeOf(review.addComment(v.env, await note(v), { start: 2, end: 8 }, "Hi"))).toBe("ambiguous_sidecar");
    expect(await codeOf(review.resolve(v.env, await note(v), TOKEN))).toBe("ambiguous_sidecar");
    expect(v.adapter.snapshot()).toEqual(before);
  });

  it("passes on core's placement refusals", async () => {
    const v = vault({ [NOTE]: "---\ntitle: Fair\n---\n\nText\n\n```\ncode here\n```\n" });
    const t = await note(v);
    expect(await codeOf(review.addSuggestion(v.env, t, { start: 4, end: 9 }, "Show"))).toBe("inside_front_matter");
    const code = t.text.indexOf("code here");
    expect(await codeOf(review.addComment(v.env, t, { start: code, end: code + 4 }, "Hi"))).toBe("inside_code_block");
    expect(await codeOf(review.addSuggestion(v.env, t, { start: 20, end: 20 }, ""))).toBe("empty_range");
    expect(v.adapter.snapshot()[NOTE]).toBe(t.text);
  });

  it("refuses a stale note: the text changed after it was read (spec 8.5)", async () => {
    const v = vault({ [NOTE]: TEXT });
    const t = await note(v);
    await v.store.writeText(NOTE, TEXT + "More.\n");
    expect(await codeOf(review.addComment(v.env, t, { start: 2, end: 8 }, "Hi"))).toBe("stale_document");
    expect(v.adapter.snapshot()[NOTE]).toBe(TEXT + "More.\n");
    expect(commentsOf(v.adapter)).toBeUndefined();
  });

  it("refuses unknown threads, decided suggestions and comments as suggestions", async () => {
    const v = withThread([A, B]);
    expect(await codeOf(review.reply(v.env, await note(v), "Zz9Zz9Zz9Zz9", "Hi"))).toBe("thread_not_found");
    expect(await codeOf(review.accept(v.env, await note(v), TOKEN))).toBe("not_a_suggestion");
    expect(await codeOf(review.reply(v.env, await note(v), "not a token!", "Hi"))).toBe("invalid_token");
    expect(await codeOf(review.reply(v.env, await note(v), TOKEN, "   "))).toBe("body_required");
  });
});

describe("writing", () => {
  it("writes people without via, and a point comment as a point", async () => {
    const v = vault({ [NOTE]: TEXT });
    const at = TEXT.indexOf("April");
    const r = await review.addComment(v.env, await note(v), { start: at, end: at }, "Or May?");
    expect(r.shape).toBe("point");
    expect(v.adapter.snapshot()[NOTE]).toContain(`<!--mica:c:${r.thread}--><!--/mica:c:${r.thread}-->April`);
    const lines = linesOf(commentsOf(v.adapter));
    expect(lines.map((l) => l.kind)).toEqual(["anchor", "comment"]);
    for (const l of lines) expect(l.actor).toEqual({ name: "Ines Okafor" });
  });

  it("puts the note back when the lines cannot be written", async () => {
    const v = vault({ [NOTE]: TEXT });
    // Every append is lost, so the read-back never finds the line.
    v.adapter.beforeAppend = () => true;
    v.adapter.files.set("notes/.mica/fixedkey0001/manifest.json", JSON.stringify({ aquamark: "0.1", key: "fixedkey0001", document: "Plan.md" }));
    v.adapter.files.set("notes/.mica/fixedkey0001/comments/comments.jsonl", "");
    v.adapter.folders.add("notes/.mica");
    v.adapter.folders.add("notes/.mica/fixedkey0001");
    v.adapter.folders.add("notes/.mica/fixedkey0001/comments");
    expect(await codeOf(review.addComment(v.env, await note(v), { start: 2, end: 8 }, "Hi"))).toBe("not_confirmed");
    expect(v.edits).toHaveLength(1);
    expect(v.adapter.snapshot()[NOTE]).toBe(TEXT);
  });

  it("reads back: a lost append is written once more", async () => {
    const v = withThread([A, B]);
    let dropped = 0;
    v.adapter.beforeAppend = () => dropped++ === 0;
    const r = await review.reply(v.env, await note(v), TOKEN, "From nine.");
    expect(dropped).toBe(2);
    expect(linesOf(v.adapter.files.get(COMMENTS)).map((l) => l.id)).toEqual(["aaaaaaaaaa01", "bbbbbbbbbb02", r.lines[0]]);
  });

  it("keeps a second writer's line appended between our read and our write", async () => {
    const v = withThread([A, B]);
    const theirs = line("cccccccccc03", "comment", "2026-11-01T10:05:00Z", { body: "Hall B.", actor: { name: "Tomas Reyes", via: "desk-agent" } });
    v.adapter.beforeAppend = (p) => {
      v.adapter.beforeAppend = null;
      v.adapter.files.set(p, (v.adapter.files.get(p) ?? "") + theirs + "\n");
    };
    const r = await review.resolve(v.env, await note(v), TOKEN);
    const text = v.adapter.files.get(COMMENTS) as string;
    expect(text.startsWith(A + "\n" + B + "\n" + theirs + "\n")).toBe(true);
    expect(linesOf(text).map((l) => l.id)).toEqual(["aaaaaaaaaa01", "bbbbbbbbbb02", "cccccccccc03", r.lines[0]]);
    const state = await review.readSidecar(v.store, await review.lookupSidecar(v.store, NOTE));
    expect(state.folded.threads[0]?.comments.map((c) => c.body)).toEqual(["Which hall?", "Hall B."]);
    expect(state.folded.threads[0]?.status).toBe("resolved");
  });

  it("keeps a line of unknown kind, and unknown keys, byte for byte", async () => {
    const odd = '{"id":"zzzzzzzzzz09",  "thread":"Vb7RwQe40mTz","kind":"vote","ts":"2026-11-01T10:00:02Z","actor":{"name":"Tomas Reyes","team":"north"},"score":3}';
    const v = withThread([A, odd, B]);
    await review.reply(v.env, await note(v), TOKEN, "Noted.");
    await review.resolve(v.env, await note(v), TOKEN);
    const text = v.adapter.files.get(COMMENTS) as string;
    expect(text.startsWith(`${A}\n${odd}\n${B}\n`)).toBe(true);
    expect(linesOf(text)).toHaveLength(5);
  });

  it("finds the sidecar by token and repairs its manifest before writing", async () => {
    const v = withThread([A, B]);
    v.adapter.files.set(MANIFEST, JSON.stringify({ aquamark: "0.1", key: KEY, document: "Old name.md", extra: true }));
    await review.reply(v.env, await note(v), TOKEN, "Found it.");
    expect(JSON.parse(v.adapter.files.get(MANIFEST) as string)).toEqual({ aquamark: "0.1", key: KEY, document: "Plan.md", extra: true });
  });
});

describe("conflict copies (spec 8.3)", () => {
  const C = line("cccccccccc03", "comment", "2026-11-01T10:00:03Z", { body: "Hall A." });
  const D = line("dddddddddd04", "resolve", "2026-11-01T10:00:04Z");
  const E = line("eeeeeeeeee05", "comment", "2026-11-01T10:00:02Z", { body: "Hall B?" });
  const ODD = '{"kind":"vote","id":"ffffffffff06","thread":"Vb7RwQe40mTz","ts":"2026-11-01T10:00:05Z","actor":{"name":"Tomas Reyes"}}';
  const COPY = `${SIDECAR}/comments/comments (copy 2).jsonl`;

  it("shows the merge of the copies without writing", async () => {
    const v = withThread([A, B, C], "Ines Okafor", { [COPY]: [A, B, E, D, ODD].map((l) => l + "\n").join("") });
    const before = v.adapter.snapshot();
    const state = await review.readSidecar(v.store, await review.lookupSidecar(v.store, NOTE));
    expect(state.copies).toEqual([COPY]);
    expect(state.folded.threads[0]?.comments.map((c) => c.body)).toEqual(["Which hall?", "Hall B?", "Hall A."]);
    expect(state.folded.threads[0]?.status).toBe("resolved");
    expect(state.folded.unknown).toBe(1);
    expect(v.adapter.snapshot()).toEqual(before);
  });

  it("appends the copy's missing lines byte for byte, in merge order, before writing, and leaves the copy", async () => {
    const copy = [A, B, E, D, ODD].map((l) => l + "\n").join("");
    const v = withThread([A, B, C], "Ines Okafor", { [COPY]: copy });
    const r = await review.reopen(v.env, await note(v), TOKEN);
    const text = v.adapter.files.get(COMMENTS) as string;
    expect(text.startsWith([A, B, C, E, D, ODD].map((l) => l + "\n").join(""))).toBe(true);
    expect(linesOf(text).map((l) => l.id).slice(6)).toEqual([r.lines[0]]);
    expect(linesOf(text)[6]).toMatchObject({ kind: "reopen" });
    expect(v.adapter.files.get(COPY)).toBe(copy);
    // A second write merges nothing more.
    await review.reply(v.env, await note(v), TOKEN, "Fine.");
    expect(linesOf(v.adapter.files.get(COMMENTS))).toHaveLength(8);
  });
});

describe("threadAt", () => {
  it("finds the innermost pair around an offset", () => {
    const inner = "Qq1Qq1Qq1Qq1";
    const doc = `a <!--mica:c:${TOKEN}-->b <!--mica:s-:${inner}-->c<!--/mica:s:${inner}--> d<!--/mica:c:${TOKEN}--> e`;
    expect(review.threadAt(doc, doc.indexOf("b"))).toBe(TOKEN);
    expect(review.threadAt(doc, doc.indexOf("c<"))).toBe(inner);
    expect(review.threadAt(doc, 0)).toBeNull();
    expect(review.threadAt(doc, doc.length)).toBeNull();
  });
});

// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { AquaMarkError, type FileStore } from "../../src/index.js";
import { scan } from "../../src/markers/index.js";
import { memoryStore, sidecarPaths } from "../../src/threads/index.js";
import {
  accept,
  addComment,
  addSuggestion,
  appendLines,
  clip,
  findQuote,
  headingAt,
  isUnsupportedDocument,
  lookupSidecar,
  mintThreadToken,
  reject,
  reopen,
  reply,
  resolve,
  storeWriter,
  type DocumentEdit,
  type DocumentWriter,
  type ReviewEnv,
} from "../../src/review/index.js";

const DOC = "notes/Plan.md";
const TEXT = ["# Spring fair", "", "The fair opens on the first Saturday of April.", "Stalls cost 40 a day.", ""].join("\n");
const ANA = { name: "Ana Lindqvist" };
const BOT = { name: "Ana Lindqvist", via: "helper-one" };
const OTHER_BOT = { name: "Jon Berg", via: "helper-two" };

/** The same bytes for the same seed. */
function seeded(seed: number): (n: number) => Uint8Array {
  let s = seed >>> 0;
  return (n) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      out[i] = s >>> 24;
    }
    return out;
  };
}

/** A clock that moves on one second per reading. */
function clock(start = Date.UTC(2026, 10, 2, 9, 0, 0)): () => Date {
  let t = start;
  return () => new Date((t += 1000) - 1000);
}

function setup(files: Record<string, string> = { [DOC]: TEXT }, extra: Partial<ReviewEnv> = {}) {
  const store = memoryStore(files);
  const env: ReviewEnv = { store, now: clock(), random: seeded(5), ...extra };
  const read = async () => ({ path: DOC, text: (await store.readText(DOC)) as string });
  return { store, env, read };
}

function rangeOf(text: string, quote: string): { start: number; end: number } {
  const at = text.indexOf(quote);
  return { start: at, end: at + quote.length };
}

function lines(store: { files(): Record<string, string> }): Record<string, unknown>[] {
  const entry = Object.entries(store.files()).find(([p]) => p.endsWith("comments/comments.jsonl"));
  return (entry?.[1] ?? "")
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

async function codeOf(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof p === "function" ? p() : p);
  } catch (err) {
    return err instanceof AquaMarkError ? err.code : "other";
  }
  return "none";
}

/** A writer over the store that records each call. */
function recording(store: FileStore, calls: string[], edits: DocumentEdit[] = []): DocumentWriter {
  const inner = storeWriter(store);
  return {
    async apply(e) {
      calls.push("apply");
      edits.push(e);
      await inner.apply(e);
    },
    async rollback(e) {
      calls.push("rollback");
      await inner.rollback(e);
    },
  };
}

describe("text helpers", () => {
  it("clip counts code points", () => {
    expect(clip("abc", 5)).toBe("abc");
    expect(clip("a😀b", 2)).toBe("a😀");
  });

  it("headingAt finds the nearest heading above, outside fences, markers removed", () => {
    const doc = [
      "# Top",
      "Setext <!--mica:c:Tok123-->title<!--/mica:c:Tok123-->",
      "---",
      "```",
      "# not a heading",
      "```",
      "text",
    ].join("\n");
    expect(headingAt(doc, doc.lastIndexOf("text"))).toBe("Setext title");
    expect(headingAt(doc, doc.indexOf("Setext"))).toBe("Top");
    expect(headingAt("no heading\nhere", 12)).toBe("");
    expect(headingAt("## Closed ##\nx", 14)).toBe("Closed");
  });

  it("findQuote skips appearances that cut a marker, and names what went wrong", () => {
    const doc = "mica <!--mica:c:Tok123-->mica<!--/mica:c:Tok123--> mica";
    expect(findQuote(doc, "mica", 1)).toEqual({ start: 0, end: 4 });
    expect(findQuote(doc, "mica", 2)).toEqual({ start: 25, end: 29 });
    expect(findQuote(doc, "mica", 3)).toEqual({ start: doc.length - 4, end: doc.length });
    expect(() => findQuote(doc, "mica", 4)).toThrow(expect.objectContaining({ code: "occurrence_not_found" }) as Error);
    expect(() => findQuote(doc, "absent")).toThrow(expect.objectContaining({ code: "quote_not_found" }) as Error);
    expect(() => findQuote(doc, "")).toThrow(expect.objectContaining({ code: "invalid_quote" }) as Error);
    expect(() => findQuote(doc, "mica", 0)).toThrow(expect.objectContaining({ code: "invalid_occurrence" }) as Error);
  });

  it("isUnsupportedDocument is true for .mdx in any case", () => {
    expect(isUnsupportedDocument("a/b.MDX")).toBe(true);
    expect(isUnsupportedDocument("a/b.md")).toBe(false);
  });

  it("mintThreadToken avoids tokens in the document and the sidecar", () => {
    const first = mintThreadToken("", [], seeded(1));
    const again = mintThreadToken(`x ${first} y`, [], seeded(1));
    expect(again).not.toBe(first);
    expect(mintThreadToken("", [first], seeded(1))).toBe(again);
  });
});

describe("adding a comment", () => {
  it("writes the document first, then an anchor line and a comment line", async () => {
    const { store, env, read } = setup();
    const calls: string[] = [];
    const edits: DocumentEdit[] = [];
    env.writer = recording(store, calls, edits);
    const range = rangeOf(TEXT, "first Saturday");
    const r = await addComment(env, await read(), ANA, range, "Which one?");
    expect(r).toMatchObject({ doc: DOC, documentChanged: true, status: "open", shape: "comment" });
    expect(r.sidecar).toMatch(/^notes\/\.mica\/[A-Za-z0-9_-]+$/);
    const doc = (await store.readText(DOC)) as string;
    expect(doc).toContain(`<!--mica:c:${r.thread}-->first Saturday<!--/mica:c:${r.thread}-->`);
    expect(calls).toEqual(["apply"]);
    expect(edits[0]).toEqual({ path: DOC, before: TEXT, after: doc, op: { kind: "comment", range, token: r.thread } });
    const written = lines(store);
    expect(written.map((l) => l.kind)).toEqual(["anchor", "comment"]);
    expect(written[0]).toMatchObject({ thread: r.thread, quote: "first Saturday", heading: "Spring fair", shape: "comment", actor: ANA });
    expect(written[1]).toMatchObject({ body: "Which one?", ts: "2026-11-02T09:00:01.000Z" });
    expect(written.map((l) => l.id)).toEqual(r.lines);
  });

  it("an empty range makes a point comment", async () => {
    const { env, read } = setup();
    const at = TEXT.indexOf("Stalls");
    const r = await addComment(env, await read(), ANA, { start: at, end: at }, "Price?");
    expect(r.shape).toBe("point");
  });

  it("writes the same bytes for the same seed and clock", async () => {
    const a = setup();
    const b = setup();
    await addComment(a.env, await a.read(), ANA, rangeOf(TEXT, "April"), "Sure?");
    await addComment(b.env, await b.read(), ANA, rangeOf(TEXT, "April"), "Sure?");
    const mask = (files: Record<string, string>): string => {
      const key = /\.mica\/([^/]+)\//.exec(Object.keys(files).join("\n"))?.[1] ?? "";
      return JSON.stringify(files).split(key).join("KEY");
    };
    expect(mask(a.store.files())).toBe(mask(b.store.files()));
  });

  it("puts the document back when the lines cannot be written", async () => {
    const { store, env, read } = setup();
    const calls: string[] = [];
    env.writer = recording(store, calls);
    const failing: FileStore = { ...store, appendText: async () => {} };
    env.store = failing;
    expect(await codeOf(addComment(env, await read(), ANA, rangeOf(TEXT, "April"), "Sure?"))).toBe("not_confirmed");
    expect(calls).toEqual(["apply", "rollback"]);
    expect(await store.readText(DOC)).toBe(TEXT);
  });

  it("refuses a stale document and writes nothing", async () => {
    const { store, env } = setup();
    const before = store.files();
    expect(await codeOf(addComment(env, { path: DOC, text: "Older text.\n" }, ANA, { start: 0, end: 5 }, "x"))).toBe("stale_document");
    expect(store.files()).toEqual(before);
  });

  it("refuses an .mdx file, a missing actor, an empty body, and an ambiguous sidecar", async () => {
    const { env, read } = setup();
    expect(await codeOf(addComment(env, { path: "a.mdx", text: "x" }, ANA, { start: 0, end: 1 }, "x"))).toBe("unsupported_document");
    expect(await codeOf(addComment(env, await read(), { name: " " }, { start: 0, end: 1 }, "x"))).toBe("actor_required");
    expect(await codeOf(addComment(env, await read(), ANA, { start: 0, end: 1 }, "  "))).toBe("body_required");
    const twin = (key: string) => ({ [sidecarPaths(DOC, key).manifestPath]: JSON.stringify({ aquamark: "0.1", key, document: "Plan.md" }) });
    const amb = setup({ [DOC]: TEXT, ...twin("aaaaaaaaaaaa"), ...twin("bbbbbbbbbbbb") });
    expect(await codeOf(addComment(amb.env, await amb.read(), ANA, { start: 0, end: 1 }, "x"))).toBe("ambiguous_sidecar");
    expect(await codeOf(lookupSidecar(amb.store, DOC))).toBe("ambiguous_sidecar");
  });
});

describe("thread actions", () => {
  async function withComment() {
    const t = setup();
    const r = await addComment(t.env, await t.read(), ANA, rangeOf(TEXT, "April"), "Sure?");
    return { ...t, token: r.thread, sidecar: r.sidecar as string };
  }

  it("reply appends a comment line; the document is untouched", async () => {
    const { store, env, read, token } = await withComment();
    const doc = await store.readText(DOC);
    const r = await reply(env, await read(), ANA, token, "Yes.");
    expect(r).toMatchObject({ documentChanged: false, status: "open", lines: [expect.any(String)] });
    expect(lines(store).at(-1)).toMatchObject({ kind: "comment", body: "Yes." });
    expect(await store.readText(DOC)).toBe(doc);
  });

  it("an agent's reply waits for another agent's live claim; a person's does not", async () => {
    const { store, env, read, token } = await withComment();
    const ref = (await lookupSidecar(store, DOC))!;
    const commentId = lines(store)[1]!.id as string;
    await appendLines(env, ref, token, OTHER_BOT, [{ kind: "claim", of: commentId, ttl_s: 600 }]);
    expect(await codeOf(reply(env, await read(), BOT, token, "Mine."))).toBe("claimed");
    expect((await reply(env, await read(), ANA, token, "Mine.")).lines).toHaveLength(1);
    expect((await reply(env, await read(), OTHER_BOT, token, "Done.")).lines).toHaveLength(1);
  });

  it("resolve and reopen append one line, and leave a thread already there alone", async () => {
    const { store, env, read, token, sidecar } = await withComment();
    expect((await resolve(env, await read(), ANA, token)).status).toBe("resolved");
    expect(await resolve(env, await read(), ANA, token)).toEqual({
      doc: DOC,
      thread: token,
      sidecar,
      lines: [],
      documentChanged: false,
      status: "resolved",
    });
    expect((await reopen(env, await read(), ANA, token)).status).toBe("open");
    expect(lines(store).map((l) => l.kind)).toEqual(["anchor", "comment", "resolve", "reopen"]);
  });

  it("refuses an unknown or malformed token", async () => {
    const { env, read } = await withComment();
    expect(await codeOf(reply(env, await read(), ANA, "Unknown1234", "x"))).toBe("thread_not_found");
    expect(await codeOf(resolve(env, await read(), ANA, "no"))).toBe("invalid_token");
  });
});

describe("suggestions", () => {
  it("replacement: quote is the old text; accept applies it, then accept and resolve", async () => {
    const { store, env, read } = setup();
    const r = await addSuggestion(env, await read(), ANA, rangeOf(TEXT, "40"), "45", "Costs went up.");
    expect(r).toMatchObject({ shape: "replace", documentChanged: true });
    expect(lines(store).map((l) => l.kind)).toEqual(["anchor", "comment"]);
    expect(lines(store)[0]).toMatchObject({ quote: "40", shape: "replace" });
    const a = await accept(env, await read(), ANA, r.thread);
    expect(a).toMatchObject({ status: "resolved", shape: "replace", documentChanged: true });
    expect(await store.readText(DOC)).toBe(TEXT.replace("40", "45"));
    expect(lines(store).slice(2).map((l) => [l.kind, l.shape])).toEqual([
      ["accept", "replace"],
      ["resolve", undefined],
    ]);
    expect(await codeOf(reject(env, await read(), ANA, r.thread))).toBe("already_decided");
  });

  it("insertion: quote is the new text; reject on a resolved thread appends only the reject line", async () => {
    const { store, env, read } = setup();
    const at = TEXT.indexOf(" a day");
    const r = await addSuggestion(env, await read(), ANA, { start: at, end: at }, " each", null);
    expect(r.shape).toBe("insert");
    expect(lines(store).map((l) => l.kind)).toEqual(["anchor"]);
    expect(lines(store)[0]).toMatchObject({ quote: " each" });
    await resolve(env, await read(), ANA, r.thread);
    await reject(env, await read(), ANA, r.thread);
    expect(await store.readText(DOC)).toBe(TEXT);
    expect(lines(store).map((l) => l.kind)).toEqual(["anchor", "resolve", "reject"]);
  });

  it("deletion, and the refusals of deciding", async () => {
    const { store, env, read } = setup();
    const r = await addSuggestion(env, await read(), ANA, rangeOf(TEXT, " a day"), "");
    expect(r.shape).toBe("delete");
    const c = await addComment(env, await read(), ANA, rangeOf(TEXT, "Spring"), "Name?");
    expect(await codeOf(accept(env, await read(), ANA, c.thread))).toBe("not_a_suggestion");
    // The markers leave the document: the suggestion is detached.
    const stripped = ((await store.readText(DOC)) as string).replace(/<!--\/?mica:s[+-]?:[A-Za-z0-9_-]+-->/g, "");
    await store.writeText(DOC, stripped);
    expect(scan(stripped).tokens).not.toContain(r.thread);
    expect(await codeOf(accept(env, await read(), ANA, r.thread))).toBe("detached");
  });

  it("hands the writer the operation, so an editor can apply it itself", async () => {
    const { store, env, read } = setup();
    const edits: DocumentEdit[] = [];
    env.writer = recording(store, [], edits);
    const range = rangeOf(TEXT, "40");
    const r = await addSuggestion(env, await read(), ANA, range, "45");
    await accept(env, await read(), ANA, r.thread);
    expect(edits.map((e) => e.op)).toEqual([
      { kind: "suggest", range, replacement: "45", token: r.thread },
      { kind: "accept", token: r.thread },
    ]);
  });

  it("refuses a replacement that is not text", async () => {
    const { env, read } = setup();
    expect(await codeOf(addSuggestion(env, await read(), ANA, { start: 0, end: 1 }, 5 as unknown as string))).toBe("invalid_replacement");
  });
});

describe("conflict copies", () => {
  async function withCopy(mode: ReviewEnv["conflictCopies"]) {
    const t = setup(undefined, mode ? { conflictCopies: mode } : {});
    const r = await addComment(t.env, await t.read(), ANA, rangeOf(TEXT, "April"), "Sure?");
    const ref = sidecarPaths(DOC, (r.sidecar as string).split("/").pop() as string);
    const extra = JSON.stringify({ id: "zzzzzzzzzz01", thread: r.thread, kind: "resolve", ts: "2026-11-02T08:00:00Z", actor: { name: "Jon Berg" } });
    const copy = `${ref.commentsPath.replace(/comments\.jsonl$/, "")}comments (copy 2).jsonl`;
    await t.store.writeText(copy, extra + "\n");
    return { ...t, token: r.thread, extra };
  }

  it("by default merges the copy's missing lines before reading, so the thread is seen resolved", async () => {
    const { store, env, read, token, extra } = await withCopy(undefined);
    const r = await resolve(env, await read(), ANA, token);
    expect(r.lines).toEqual([]);
    const text = Object.entries(store.files()).find(([p]) => p.endsWith("comments/comments.jsonl"))?.[1] as string;
    expect(text.endsWith(extra + "\n")).toBe(true);
  });

  it("with ignore, reads comments.jsonl alone and writes no merge", async () => {
    const { store, env, read, token, extra } = await withCopy("ignore");
    const r = await resolve(env, await read(), ANA, token);
    expect(r.lines).toHaveLength(1);
    const text = Object.entries(store.files()).find(([p]) => p.endsWith("comments/comments.jsonl"))?.[1] as string;
    expect(text.includes(extra)).toBe(false);
  });
});

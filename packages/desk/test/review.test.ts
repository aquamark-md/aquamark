// SPDX-License-Identifier: MIT
import { markers, threads } from "@aquamark/core";
import { describe, expect, it } from "vitest";
import { actions, drawnStatus, loadThreads, refusalText, type ActionContext } from "../src/app/review.js";
import { OpenDocument } from "../src/app/session.js";
import { fileStore } from "../src/storage/file-store.js";
import { handleStorage } from "../src/storage/handle.js";
import { fakeRoot, seedFake } from "./fake-handles.js";

const DOC = "# Launch\n\nThe launch moves to the second week of May.\n\nTeams: ten teams.\n";

async function setup(files: Record<string, string> = { "Launch.md": DOC }) {
  const root = fakeRoot();
  for (const [p, t] of Object.entries(files)) await seedFake(root, p, t);
  const storage = handleStorage(root);
  const store = fileStore(storage);
  const doc = await OpenDocument.open(storage, "Launch.md");
  const ctx = (name: string): ActionContext => ({ store, doc, actor: { name } });
  const state = () => loadThreads(store, doc.path, doc.text);
  const disk = async (p = "Launch.md") => (await store.readText(p)) ?? "";
  return { root, storage, store, doc, ctx, state, disk };
}

function rangeOf(text: string, quote: string) {
  const start = text.indexOf(quote);
  return { start, end: start + quote.length };
}

describe("threads in the app", () => {
  it("shows nothing for a document without a sidecar", async () => {
    const { state } = await setup();
    const s = await state();
    expect(s).toMatchObject({ sidecar: null, ambiguous: false, threads: [], skipped: 0, unknown: 0, copies: [], missing: 0 });
  });

  it("comments, replies as a second person, resolves and reopens, all through core", async () => {
    const { ctx, doc, state, disk } = await setup();
    const r = await actions.comment(ctx("Ines Okafor"), rangeOf(doc.text, "second week of May"), "Is this final?");
    expect(r.documentChanged).toBe(true);
    expect(await disk()).toBe(doc.text);
    expect(markers.strip(doc.text)).toBe(DOC);
    await actions.reply(ctx("Tomas Lind"), r.thread, "Yes, agreed on Monday.");
    let s = await state();
    expect(s.threads).toHaveLength(1);
    const t = s.threads[0]!;
    expect(t).toMatchObject({ token: r.thread, present: true, shape: "comment", status: "open", quote: "second week of May" });
    expect(t.comments.map((c) => [c.actor.name, c.body])).toEqual([
      ["Ines Okafor", "Is this final?"],
      ["Tomas Lind", "Yes, agreed on Monday."],
    ]);
    expect(t.range && doc.text.slice(t.range.start, t.range.end)).toContain("second week of May");
    await actions.resolve(ctx("Tomas Lind"), r.thread);
    s = await state();
    expect(s.threads[0]?.status).toBe("resolved");
    expect(drawnStatus(s.threads[0]!)).toBe("resolved");
    await actions.reopen(ctx("Ines Okafor"), r.thread);
    expect((await state()).threads[0]?.status).toBe("open");
  });

  it("never writes a via field: the app writes for people only", async () => {
    const { ctx, doc, state, store } = await setup();
    await actions.comment(ctx("Ines Okafor"), rangeOf(doc.text, "ten teams"), "Which ones?");
    const s = await state();
    const raw = (await store.readText(s.sidecar!.commentsPath)) ?? "";
    expect(raw).not.toContain('"via"');
  });

  it("suggests a replacement, a deletion and an insertion, and accepts or rejects them", async () => {
    const { ctx, doc, state, disk } = await setup();
    const rep = await actions.suggest(ctx("Ines Okafor"), rangeOf(doc.text, "second week"), "third week");
    const del = await actions.suggest(ctx("Ines Okafor"), rangeOf(doc.text, "Teams: "), "");
    const ins = await actions.suggest(ctx("Ines Okafor"), { start: doc.text.indexOf("May") + 3, end: doc.text.indexOf("May") + 3 }, " or June");
    let s = await state();
    const shapes = Object.fromEntries(s.threads.map((t) => [t.token, t.suggestion?.kind]));
    expect(shapes).toEqual({ [rep.thread]: "replace", [del.thread]: "delete", [ins.thread]: "insert" });
    await actions.accept(ctx("Tomas Lind"), rep.thread);
    await actions.reject(ctx("Tomas Lind"), del.thread);
    await actions.accept(ctx("Tomas Lind"), ins.thread);
    expect(markers.strip(await disk())).toBe("# Launch\n\nThe launch moves to the third week of May or June.\n\nTeams: ten teams.\n");
    s = await state();
    for (const t of s.threads) expect(t.status).toBe("resolved");
    expect(drawnStatus(s.threads.find((t) => t.token === rep.thread)!)).toBe("accepted");
    expect(drawnStatus(s.threads.find((t) => t.token === del.thread)!)).toBe("rejected");
    expect(s.threads.find((t) => t.token === rep.thread)?.decision?.actor.name).toBe("Tomas Lind");
  });

  it("refuses an action, writing nothing, when the document changed underneath (spec 8.5)", async () => {
    const { ctx, doc, root, state, disk } = await setup();
    await seedFake(root, "Launch.md", `${DOC}Theirs.\n`);
    await expect(actions.comment(ctx("Ines Okafor"), rangeOf(doc.text, "ten teams"), "Which?")).rejects.toMatchObject({ code: "stale_document" });
    expect(await disk()).toBe(`${DOC}Theirs.\n`);
    expect((await state()).sidecar).toBeNull();
    expect(refusalText({ code: "stale_document" })).toMatch(/nothing was written/);
  });

  it("shows a thread whose markers are gone as detached, with its heading", async () => {
    const { ctx, doc, store } = await setup();
    const r = await actions.comment(ctx("Ines Okafor"), rangeOf(doc.text, "ten teams"), "Which?");
    const s = await loadThreads(store, doc.path, markers.strip(doc.text));
    expect(s.threads).toEqual([expect.objectContaining({ token: r.thread, present: false, range: null, quote: "ten teams", heading: "Launch" })]);
  });

  it("keeps unknown and malformed lines untouched and counts them", async () => {
    const { ctx, doc, state, store } = await setup();
    const r = await actions.comment(ctx("Ines Okafor"), rangeOf(doc.text, "ten teams"), "Which?");
    const path = (await state()).sidecar!.commentsPath;
    const extra = `${JSON.stringify({ id: "x1", thread: r.thread, kind: "vote", ts: "2026-01-01T00:00:00Z", actor: { name: "Ana" }, weight: 3 })}\nnot json\n`;
    await store.appendText(path, extra);
    const before = await store.readText(path);
    const s = await state();
    expect(s.unknown).toBe(1);
    expect(s.skipped).toBe(1);
    await actions.reply(ctx("Tomas Lind"), r.thread, "All ten.");
    const after = (await store.readText(path)) ?? "";
    expect(after.startsWith(before ?? "-")).toBe(true);
  });

  it("finds conflict copies, counts what they add, and merges them on request", async () => {
    const { ctx, doc, state, store } = await setup();
    const r = await actions.comment(ctx("Ines Okafor"), rangeOf(doc.text, "ten teams"), "Which?");
    const s0 = await state();
    const path = s0.sidecar!.commentsPath;
    const main = (await store.readText(path)) ?? "";
    const line = threads.serializeLine(threads.createLine({ thread: r.thread, kind: "comment", body: "From the other laptop.", actor: { name: "Tomas Lind" } }, new Date(Date.now() + 60_000)));
    const copy = path.replace(/comments\.jsonl$/, "comments (copy 2).jsonl");
    await store.writeText(copy, `${main}${line}\n`);
    const s1 = await state();
    expect(s1.copies).toEqual([copy]);
    expect(s1.missing).toBe(1);
    expect(s1.threads[0]?.comments.map((c) => c.body)).toEqual(["Which?", "From the other laptop."]);
    expect(await actions.mergeCopies(store, s1.sidecar!)).toBe(1);
    const s2 = await state();
    expect(s2.missing).toBe(0);
    expect(await store.readText(copy)).toBe(`${main}${line}\n`);
  });

  it("reports who holds a live claim, and until when", async () => {
    const { ctx, doc, state, store } = await setup();
    const r = await actions.comment(ctx("Ines Okafor"), rangeOf(doc.text, "ten teams"), "Which?");
    const s0 = await state();
    const commentId = s0.threads[0]!.comments[0]!.id;
    const claim = threads.createLine({ thread: r.thread, kind: "claim", of: commentId, ttl_s: 600, actor: { name: "Ines Okafor", via: "Helper" } } as never, new Date());
    await store.appendText(s0.sidecar!.commentsPath, `${threads.serializeLine(claim)}\n`);
    const s = await state();
    expect(s.threads[0]?.claims).toEqual([{ commentId, actor: { name: "Ines Okafor", via: "Helper" }, until: expect.stringMatching(/Z$/) }]);
    const later = await loadThreads(store, doc.path, doc.text, new Date(Date.now() + 3600_000));
    expect(later.threads[0]?.claims).toEqual([]);
  });

  it("says so, and writes nothing, when more than one sidecar claims the document", async () => {
    const { ctx, doc, state, store } = await setup();
    const r = await actions.comment(ctx("Ines Okafor"), rangeOf(doc.text, "ten teams"), "Which?");
    const s0 = await state();
    const other = s0.sidecar!.dir.replace(/[^/]+$/, "second");
    await store.writeText(`${other}/manifest.json`, JSON.stringify({ aquamark: "0.1", key: "second", document: "Launch.md" }));
    await store.writeText(`${other}/comments/comments.jsonl`, "");
    const s = await state();
    expect(s.ambiguous).toBe(true);
    expect(s.sidecar).toBeNull();
    await expect(actions.reply(ctx("Tomas Lind"), r.thread, "Hm.")).rejects.toMatchObject({ code: "ambiguous_sidecar" });
  });

  it("puts refusals in words without file content", () => {
    for (const code of ["claimed", "already_decided", "detached", "inside_code_block", "table_structure", "empty_range", "something_new"]) {
      const words = refusalText({ code });
      expect(words.length).toBeGreaterThan(10);
    }
    expect(refusalText({ code: "something_new" })).toContain("something_new");
  });
});

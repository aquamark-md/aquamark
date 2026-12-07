// SPDX-License-Identifier: MIT
/**
 * When a note is open in an editor, the plugin applies its edits through
 * @aquamark/codemirror's commands. These tests run every note-changing action
 * with a writer that does exactly that on an editor state, and check that the
 * command's result is, byte for byte, the text review.ts planned with core.
 */
import { describe, expect, it } from "vitest";
import { AquaMarkError, markers, type FileStore } from "@aquamark/core";
import { EditorState } from "@codemirror/state";
import * as review from "../src/review";
import { planTransaction, rollbackTransaction } from "../src/editor";
import { threadStatuses } from "../src/model";
import { commentsOf, vault, type Vault } from "./helpers";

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
  "1. Tea 🍵 and cake",
  "",
  "> Bring a coat.",
  "",
].join("\n");

/** A writer that applies each note edit through the editor command, and counts them. */
function editorWriter(store: FileStore, seen: { viaEditor: number }): review.DocumentWriter {
  return {
    async apply(e) {
      const text = (await store.readText(e.path)) as string;
      if (text !== e.before) throw new AquaMarkError("stale_document", "the note changed");
      if (!e.op) throw new Error("a note edit without an operation");
      const tr = planTransaction(EditorState.create({ doc: text }), { ...e, op: e.op });
      seen.viaEditor += 1;
      await store.writeText(e.path, tr.newDoc.toString());
    },
    async rollback() {
      // Not reached in these tests.
    },
  };
}

function editorVault(seed: number): { v: Vault; seen: { viaEditor: number } } {
  const v = vault({ [NOTE]: TEXT }, "Ines Okafor", seed);
  const seen = { viaEditor: 0 };
  v.env.writer = editorWriter(v.store, seen);
  return { v, seen };
}

async function note(v: Vault): Promise<review.DocumentTarget> {
  return { path: NOTE, text: (await v.store.readText(NOTE)) as string };
}

function rangeOf(text: string, quote: string): { start: number; end: number } {
  const at = text.indexOf(quote);
  if (at < 0) throw new Error("quote not in fixture");
  return { start: at, end: at + quote.length };
}

describe("note edits through the editor commands", () => {
  it("give the same note as review.ts for comment, suggest, accept and reject", async () => {
    const plain = vault({ [NOTE]: TEXT }, "Ines Okafor", 23);
    const { v, seen } = editorVault(23);
    const same = async (): Promise<void> => expect(v.adapter.snapshot()[NOTE]).toBe(plain.adapter.snapshot()[NOTE]);
    const both = async <T>(fn: (w: Vault) => Promise<T>): Promise<[T, T]> => [await fn(plain), await fn(v)];

    let t = TEXT;
    const [c1] = await both(async (w) => review.addComment(w.env, await note(w), rangeOf(t, "first Saturday"), "Booked?"));
    await same();
    t = (await plain.store.readText(NOTE)) as string;
    await both(async (w) => review.addComment(w.env, await note(w), rangeOf(t, "Rolls with seeds"), "Which bakery?"));
    await same();
    t = (await plain.store.readText(NOTE)) as string;
    await both(async (w) => review.addComment(w.env, await note(w), rangeOf(t, "Bring"), "Rain?"));
    await same();
    t = (await plain.store.readText(NOTE)) as string;
    const p = rangeOf(t, "## Food").end;
    await both(async (w) => review.addComment(w.env, await note(w), { start: p, end: p }, "A point."));
    await same();

    t = (await plain.store.readText(NOTE)) as string;
    const [s1] = await both(async (w) => review.addSuggestion(w.env, await note(w), rangeOf(t, "40"), "45", "Costs went up."));
    await same();
    await both(async (w) => review.accept(w.env, await note(w), s1.thread));
    await same();

    t = (await plain.store.readText(NOTE)) as string;
    const [s2] = await both(async (w) => review.addSuggestion(w.env, await note(w), rangeOf(t, " in paper cups"), ""));
    await same();
    await both(async (w) => review.reject(w.env, await note(w), s2.thread));
    await same();

    t = (await plain.store.readText(NOTE)) as string;
    const at = rangeOf(t, "Tea 🍵").end;
    const [s3] = await both(async (w) => review.addSuggestion(w.env, await note(w), { start: at, end: at }, " with milk"));
    await same();
    await both(async (w) => review.accept(w.env, await note(w), s3.thread));
    await same();

    t = (await plain.store.readText(NOTE)) as string;
    const [s4] = await both(async (w) => review.addSuggestion(w.env, await note(w), rangeOf(t, "Spring"), "Summer"));
    await same();
    await both(async (w) => review.reject(w.env, await note(w), s4.thread));
    await same();

    // A suggestion inside a commented span, then accepted.
    t = (await plain.store.readText(NOTE)) as string;
    const [s5] = await both(async (w) => review.addSuggestion(w.env, await note(w), rangeOf(t, "Saturday"), "Sunday"));
    await same();
    await both(async (w) => review.accept(w.env, await note(w), s5.thread));
    await same();

    expect(markers.isToken(c1.thread)).toBe(true);
    // 4 comments, 5 suggestions, 5 decisions: every note edit went through the editor.
    expect(seen.viaEditor).toBe(14);
    // The thread lines match too; only the sidecar's folder name, minted by the platform, differs.
    expect(commentsOf(v.adapter)).toBe(commentsOf(plain.adapter));
  });

  it("refuses a note that changed after the edit was planned", () => {
    const state = EditorState.create({ doc: "Hello there." });
    const edit = { path: NOTE, before: "Hello.", after: "x", op: { kind: "accept" as const, token: "abcdefgh" } };
    expect(() => planTransaction(state, edit)).toThrow(expect.objectContaining({ code: "stale_document" }) as Error);
  });

  it("refuses when the command gives other text than planned", () => {
    const doc = "Hello there.";
    const state = EditorState.create({ doc });
    const edit = {
      path: NOTE,
      before: doc,
      after: "Hello there!",
      op: { kind: "comment" as const, range: { start: 0, end: 5 }, token: "abcdefgh" },
    };
    expect(() => planTransaction(state, edit)).toThrow(expect.objectContaining({ code: "edit_mismatch" }) as Error);
  });

  it("passes on the command's own refusal", () => {
    const doc = "Hello there.";
    const state = EditorState.create({ doc });
    const edit = { path: NOTE, before: doc, after: doc, op: { kind: "accept" as const, token: "abcdefgh" } };
    expect(() => planTransaction(state, edit)).toThrow(AquaMarkError);
  });

  it("rolls back only when the editor still holds the edit's result", () => {
    const after = EditorState.create({ doc: "Hello, there." });
    const tr = rollbackTransaction(after, "Hello there.", "Hello, there.");
    expect(tr?.newDoc.toString()).toBe("Hello there.");
    expect(rollbackTransaction(EditorState.create({ doc: "Changed." }), "Hello there.", "Hello, there.")).toBeNull();
  });
});

describe("thread statuses for the editor", () => {
  it("are open or resolved, or accepted or rejected once decided", async () => {
    const { v } = editorVault(5);
    const a = await review.addComment(v.env, await note(v), rangeOf(TEXT, "Stalls"), "Why?");
    let t = (await v.store.readText(NOTE)) as string;
    const b = await review.addComment(v.env, await note(v), rangeOf(t, "Food"), "More?");
    await review.resolve(v.env, await note(v), b.thread);
    t = (await v.store.readText(NOTE)) as string;
    const c = await review.addSuggestion(v.env, await note(v), rangeOf(t, "April"), "May");
    await review.accept(v.env, await note(v), c.thread);
    t = (await v.store.readText(NOTE)) as string;
    const d = await review.addSuggestion(v.env, await note(v), rangeOf(t, "coat"), "hat");
    await review.reject(v.env, await note(v), d.thread);
    const sidecar = await review.lookupSidecar(v.store, NOTE);
    const state = await review.readSidecar(v.store, sidecar);
    const map = threadStatuses(state.folded);
    expect(Object.fromEntries(map)).toEqual({
      [a.thread]: "open",
      [b.thread]: "resolved",
      [c.thread]: "accepted",
      [d.thread]: "rejected",
    });
  });
});

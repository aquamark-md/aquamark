// SPDX-License-Identifier: MIT
import { markers } from "@aquamark/core";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  acceptSuggestion,
  addComment,
  addSuggestion,
  aquamark,
  isRefusal,
  newThreadToken,
  rejectSuggestion,
  removeThread,
  selectedThread,
  type CommandResult,
} from "../src/index.js";
import { T, U, c, del, ins, make, text } from "./helpers.js";

function apply(state: EditorState, result: CommandResult): EditorState {
  if (isRefusal(result)) throw new Error(`refused: ${result.refused}`);
  return state.update(result).state;
}

describe("addComment", () => {
  it("wraps the range and returns the token", () => {
    const s = make("The launch moves to May.");
    const r = addComment(s, { from: 20, to: 23 }, T);
    expect(isRefusal(r)).toBe(false);
    expect((r as { token: string }).token).toBe(T);
    expect(text(apply(s, r))).toBe(`The launch moves to ${c(T, "May")}.`);
  });

  it("takes the token from the facet when none is given", () => {
    const s = EditorState.create({ doc: "abc", extensions: [aquamark(), newThreadToken.of(() => U)] });
    const r = addComment(s, { from: 1, to: 2 });
    expect(text(apply(s, r))).toBe(`a${c(U, "b")}c`);
  });

  it("mints a token when there is no facet", () => {
    const s = make("abc");
    const r = addComment(s, { from: 1, to: 2 });
    if (isRefusal(r)) throw new Error("refused");
    expect(markers.isToken(r.token)).toBe(true);
    expect(r.token).toHaveLength(markers.DEFAULT_TOKEN_LENGTH);
  });

  it("makes a point comment from an empty range", () => {
    const s = make("ab");
    expect(text(apply(s, addComment(s, { from: 1, to: 1 }, T)))).toBe(`a${c(T, "")}b`);
  });

  it("refuses with core's reason", () => {
    const s = make("```\ncode\n```\n");
    expect(addComment(s, { from: 4, to: 8 }, T)).toEqual({ refused: "inside_code_block" });
    expect(addComment(make("abc"), { from: 0, to: 1 }, "bad token")).toEqual({ refused: "invalid_token" });
  });

  it("emits one small change", () => {
    const s = make("aaaa bbbb cccc");
    const r = addComment(s, { from: 5, to: 9 }, T);
    if (isRefusal(r)) throw new Error("refused");
    const tr = s.update(r);
    let count = 0;
    tr.changes.iterChanges((fromA, toA) => {
      count++;
      expect(fromA).toBe(5);
      expect(toA).toBe(9);
    });
    expect(count).toBe(1);
  });

  it("keeps CR LF line breaks when the state uses them", () => {
    const doc = "One\r\nTwo three\r\nFour";
    const s = EditorState.create({ doc, extensions: [aquamark(), EditorState.lineSeparator.of("\r\n")] });
    // "three" is at string offset 9, editor position 8.
    const r = addComment(s, { from: 8, to: 13 }, T);
    const next = apply(s, r);
    expect(next.sliceDoc(0, next.doc.length)).toBe(`One\r\nTwo ${c(T, "three")}\r\nFour`);
  });
});

describe("addSuggestion", () => {
  it("writes a replacement", () => {
    const s = make("Ship on Monday.");
    expect(text(apply(s, addSuggestion(s, { from: 8, to: 14 }, "Tuesday", T)))).toBe(`Ship on ${del(T, "Monday")}${ins(T, "Tuesday")}.`);
  });

  it("refuses a suggestion inside another", () => {
    const s = make(`Ship ${ins(U, "soon")}.`);
    const inner = s.doc.toString().indexOf("soon");
    expect(addSuggestion(s, { from: inner, to: inner + 2 }, "x", T)).toEqual({ refused: "inside_suggestion" });
  });

  it("refuses an empty edit", () => {
    expect(addSuggestion(make("abc"), { from: 1, to: 1 }, "", T)).toEqual({ refused: "empty_range" });
  });
});

describe("accept, reject and remove", () => {
  const doc = `Ship on ${del(T, "Monday")}${ins(T, "Tuesday")}, ${c(U, "early")}.`;

  it("accept keeps the new text", () => {
    const s = make(doc);
    expect(text(apply(s, acceptSuggestion(s, T)))).toBe(`Ship on Tuesday, ${c(U, "early")}.`);
  });

  it("reject keeps the old text", () => {
    const s = make(doc);
    expect(text(apply(s, rejectSuggestion(s, T)))).toBe(`Ship on Monday, ${c(U, "early")}.`);
  });

  it("remove keeps the text of a comment", () => {
    const s = make(doc);
    expect(text(apply(s, removeThread(s, U)))).toBe(`Ship on ${del(T, "Monday")}${ins(T, "Tuesday")}, early.`);
  });

  it("refuse when nothing changes", () => {
    const s = make(doc);
    expect(acceptSuggestion(s, U)).toEqual({ refused: "nothing_to_change" });
    expect(removeThread(s, "NoSuchTok1")).toEqual({ refused: "nothing_to_change" });
  });

  it("are not changed by the edit rule even when they remove half a pair", () => {
    const orphanish = `a <!--mica:c:${U}-->b ${c(T, "c")}`;
    const s = make(orphanish);
    expect(text(apply(s, removeThread(s, U)))).toBe(`a b ${c(T, "c")}`);
  });
});

describe("selectedThread", () => {
  it("is the innermost thread holding the main selection head", () => {
    const doc = `x ${c(T, `alpha ${c(U, "beta")} delta`)} y`;
    const at = (pos: number): string | null => selectedThread(make(doc).update({ selection: { anchor: pos } }).state);
    expect(at(0)).toBe(null);
    expect(at(doc.indexOf("alpha"))).toBe(T);
    expect(at(doc.indexOf("beta"))).toBe(U);
    expect(at(doc.length)).toBe(null);
  });

  it("counts a point comment from its open marker to its close marker", () => {
    const doc = `x${c(T, "")}y`;
    expect(selectedThread(make(doc).update({ selection: { anchor: 1 } }).state)).toBe(T);
    expect(selectedThread(make(doc).update({ selection: { anchor: doc.length - 1 } }).state)).toBe(T);
    expect(selectedThread(make(doc).update({ selection: { anchor: 0 } }).state)).toBe(null);
  });
});

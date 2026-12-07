// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { createEditor, diff, lineBreakOf, toOffset, toPos } from "../src/app/editor.js";

function crlfState(text: string): EditorState {
  return EditorState.create({ doc: text, extensions: EditorState.lineSeparator.of("\r\n") });
}

describe("positions and offsets", () => {
  it("are the same with LF line breaks", () => {
    const s = EditorState.create({ doc: "a\nb\nc" });
    expect(toOffset(s, 4)).toBe(4);
    expect(toPos(s, 4)).toBe(4);
  });

  it("convert with CRLF line breaks", () => {
    const s = crlfState("ab\r\ncd\r\nef");
    expect(s.sliceDoc()).toBe("ab\r\ncd\r\nef");
    expect(toOffset(s, 3)).toBe(4); // "c"
    expect(toOffset(s, 6)).toBe(8); // "e"
    expect(toPos(s, 4)).toBe(3);
    expect(toPos(s, 8)).toBe(6);
    expect(toPos(s, 3)).toBe(2); // inside the break: its start
  });

  it("picks the file's line break", () => {
    expect(lineBreakOf("a\r\nb")).toBe("\r\n");
    expect(lineBreakOf("a\nb")).toBe("\n");
  });
});

describe("diff", () => {
  it("finds the smallest change", () => {
    expect(diff("hello world", "hello brave world")).toEqual({ from: 6, to: 6, insert: "brave " });
    expect(diff("same", "same")).toBeNull();
  });
  it("never splits a CRLF pair or a surrogate pair", () => {
    const c = diff("a\r\nb", "a\r\r\nb")!;
    expect("a\r\nb".slice(0, c.from) + c.insert + "a\r\nb".slice(c.to)).toBe("a\r\r\nb");
    const s = diff("x😀y", "x😃y")!;
    expect(s.from).toBe(1);
    expect(s.insert).toBe("😃");
  });
});

describe("editor", () => {
  const options = (parent: HTMLElement, text: string) => ({
    parent,
    text,
    label: "Source",
    dark: false,
    onChange: () => {},
    onThreadSelected: () => {},
    status: () => undefined,
  });

  it("keeps the document's bytes, markers, guards and CRLF included", () => {
    const text = "﻿Orders close.\r\n&#8288;<!--mica:c:k3J9qzPl2Xa1-->Late orders<!--/mica:c:k3J9qzPl2Xa1--> ship.\r\n";
    const ed = createEditor(options(document.createElement("div"), text));
    expect(ed.text()).toBe(text);
    const next = text.replace("ship.", "ship on Monday.");
    ed.setText(next);
    expect(ed.text()).toBe(next);
    ed.destroy();
  });

  it("reports and sets selections in file offsets", () => {
    const text = "one\r\ntwo three\r\n";
    const ed = createEditor(options(document.createElement("div"), text));
    const start = text.indexOf("three");
    ed.select(start, start + 5);
    expect(ed.selection()).toEqual({ start, end: start + 5 });
    expect(text.slice(ed.selection().start, ed.selection().end)).toBe("three");
    ed.destroy();
  });

  it("loads a new document with a fresh history", () => {
    const ed = createEditor(options(document.createElement("div"), "a\n"));
    ed.load("b\r\nc\r\n");
    expect(ed.text()).toBe("b\r\nc\r\n");
    ed.destroy();
  });
});

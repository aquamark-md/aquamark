// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { cursorCharLeft, cursorCharRight, deleteCharBackward, deleteCharForward, history, undo } from "@codemirror/commands";
import { EditorState, type Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import {
  acceptSelectedSuggestion,
  aquamark,
  commentOnSelection,
  removeSelectedThread,
  type AquaMarkOptions,
} from "../src/index.js";
import { T, U, c, close, del, ins, open } from "./helpers.js";

const views: EditorView[] = [];

function mount(doc: string, options: AquaMarkOptions = {}, extra: Extension = []): EditorView {
  const parent = document.createElement("div");
  document.body.appendChild(parent);
  const view = new EditorView({ parent, state: EditorState.create({ doc, extensions: [aquamark(options), extra] }) });
  views.push(view);
  return view;
}

afterEach(() => {
  for (const v of views.splice(0)) {
    v.destroy();
    v.dom.parentElement?.remove();
  }
});

const doc = `Para.\n&#8288;${c(T, "Late orders")} ship on ${del(U, "Monday")}${ins(U, "Tuesday")}.\nPoint${c("Pq8sDf2GhJ4k", "")} here.`;

function textOf(view: EditorView): string {
  return view.state.sliceDoc(0, view.state.doc.length);
}

/** A clipboard event carrying a stand-in for `clipboardData`, as jsdom has none. */
function clipboardEvent(type: string, data: Map<string, string>): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    value: {
      getData: (t: string) => data.get(t) ?? "",
      setData: (t: string, v: string) => void data.set(t, v),
      clearData: () => data.clear(),
    },
  });
  return event;
}

describe("the view", () => {
  it("shows no marker text and no guard", () => {
    const view = mount(doc);
    const shown = view.contentDOM.textContent ?? "";
    expect(shown).not.toMatch(/mica:/);
    expect(shown).not.toContain("&#8288;");
    expect(shown).not.toContain("⁠");
    expect(shown).toContain("Late orders ship on MondayTuesday.");
    expect(view.contentDOM.querySelectorAll(".am-anchor")).toHaveLength(1);
    expect(view.contentDOM.querySelectorAll(".am-delete")).toHaveLength(1);
    expect(view.contentDOM.querySelectorAll(".am-insert")).toHaveLength(1);
    expect(view.contentDOM.querySelectorAll(".am-point")).toHaveLength(1);
    // Display never changes the document.
    expect(textOf(view)).toBe(doc);
  });

  it("shows an orphan as written", () => {
    const view = mount(`a <!--mica:c:${T}--> b`);
    expect(view.contentDOM.querySelector(".am-orphan")?.textContent).toBe(open(T));
  });

  it("moves the cursor over hidden markers, never into them", () => {
    const view = mount(doc);
    const hidden: [number, number][] = [];
    const re = /(?:&#8288;|⁠)?<!--\/?mica:[^>]*-->/g;
    for (const m of doc.matchAll(re)) hidden.push([m.index, m.index + m[0].length]);
    const inside = (pos: number): boolean => hidden.some(([from, to]) => from < pos && pos < to);
    const visited = new Set<number>();
    for (let i = 0; i < doc.length && view.state.selection.main.head < doc.length; i++) {
      cursorCharRight(view);
      const head = view.state.selection.main.head;
      expect(inside(head)).toBe(false);
      visited.add(head);
    }
    expect(view.state.selection.main.head).toBe(doc.length);
    // Far fewer stops than characters: each marker is stepped over at once.
    expect(visited.size).toBeLessThan(doc.length / 2);
    for (let i = 0; i < doc.length && view.state.selection.main.head > 0; i++) {
      cursorCharLeft(view);
      expect(inside(view.state.selection.main.head)).toBe(false);
    }
    expect(view.state.selection.main.head).toBe(0);
  });

  it("deletes the character before a hidden marker on Backspace, and undo restores the bytes", () => {
    const view = mount(doc, {}, history());
    const after = doc.indexOf("Late");
    view.dispatch({ selection: { anchor: after } });
    deleteCharBackward(view);
    expect(textOf(view)).toBe(`Para.&#8288;${c(T, "Late orders")}${doc.slice(doc.indexOf(" ship"))}`);
    undo(view);
    expect(textOf(view)).toBe(doc);
  });

  it("steps over a point comment on Backspace and Delete, keeping the thread", () => {
    const point = c("Pq8sDf2GhJ4k", "");
    const at = doc.indexOf(point);
    const view = mount(doc, {}, history());
    view.dispatch({ selection: { anchor: at + point.length } });
    deleteCharBackward(view);
    expect(textOf(view)).toBe(`${doc.slice(0, at - 1)}${point} here.`);
    expect(view.state.selection.main.head).toBe(at - 1);
    undo(view);
    expect(textOf(view)).toBe(doc);

    view.dispatch({ selection: { anchor: at } });
    deleteCharForward(view);
    expect(textOf(view)).toBe(`${doc.slice(0, at)}${point}here.`);
    expect(view.state.selection.main.head).toBe(at);
  });

  it("keeps an emptied comment when Backspace reaches it", () => {
    const view = mount(`ab${c(T, "x")}cd`);
    view.dispatch({ selection: { anchor: 2 + open(T).length + 1 } });
    deleteCharBackward(view);
    expect(textOf(view)).toBe(`ab${c(T, "")}cd`);
    view.dispatch({ selection: { anchor: 2 + c(T, "").length } });
    deleteCharBackward(view);
    expect(textOf(view)).toBe(`a${c(T, "")}cd`);
  });

  it("copies and cuts without markers, keeping half a pair in the document", () => {
    const view = mount(doc);
    const from = doc.indexOf("Para");
    const to = doc.indexOf("orders");
    // The view handles copy only while the page's selection is in the editor.
    view.focus();
    view.dispatch({ selection: { anchor: from, head: to } });
    const data = new Map<string, string>();
    view.contentDOM.dispatchEvent(clipboardEvent("copy", data));
    expect(data.get("text/plain")).toBe("Para.\nLate ");
    expect(textOf(view)).toBe(doc);

    view.contentDOM.dispatchEvent(clipboardEvent("cut", data));
    expect(data.get("text/plain")).toBe("Para.\nLate ");
    expect(textOf(view)).toBe(`&#8288;${open(T)}orders${close(T)}${doc.slice(doc.indexOf(" ship"))}`);
  });

  it("pastes without markers", () => {
    const view = mount("ab");
    view.dispatch({ selection: { anchor: 1 } });
    const data = new Map([["text/plain", `x&#8288;${c(U, "y")}z`]]);
    view.contentDOM.dispatchEvent(clipboardEvent("paste", data));
    expect(textOf(view)).toBe("axyzb");
  });

  it("tells the host which thread is selected, after the update", async () => {
    const calls: (string | null)[] = [];
    const view = mount(doc, { onThreadSelected: (token) => calls.push(token) });
    view.dispatch({ selection: { anchor: doc.indexOf("orders") } });
    expect(calls).toEqual([]);
    await Promise.resolve();
    expect(calls).toEqual([T]);
    view.dispatch({ selection: { anchor: doc.indexOf("orders") + 2 } });
    view.dispatch({ selection: { anchor: doc.indexOf("Tuesday") } });
    await Promise.resolve();
    expect(calls).toEqual([T, U]);
    view.dispatch({ selection: { anchor: 0 } });
    await Promise.resolve();
    expect(calls).toEqual([T, U, null]);
  });

  it("runs the view commands", () => {
    const view = mount("Ship on Monday.", { newThreadToken: () => T });
    view.dispatch({ selection: { anchor: 8, head: 14 } });
    expect(commentOnSelection(view)).toBe(true);
    expect(textOf(view)).toBe(`Ship on ${c(T, "Monday")}.`);
    view.dispatch({ selection: { anchor: textOf(view).indexOf("Monday") } });
    expect(acceptSelectedSuggestion(view)).toBe(false);
    expect(removeSelectedThread(view)).toBe(true);
    expect(textOf(view)).toBe("Ship on Monday.");
    expect(removeSelectedThread(view)).toBe(false);
  });
});

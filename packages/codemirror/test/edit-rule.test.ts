// SPDX-License-Identifier: MIT
import { copyLineDown, deleteCharBackward, deleteCharForward, history, isolateHistory, moveLineUp, redo, undo } from "@codemirror/commands";
import { EditorSelection, type EditorState, type StateCommand } from "@codemirror/state";
import type { Command } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { dropMarkers } from "../src/index.js";
import { T, U, c, close, ins, make, open, text, user } from "./helpers.js";

// "One " 0-4, open 4-30, "two three" 30-39, close 39-66, " four." 66-72
const DOC = `One ${c(T, "two three")} four.`;

/**
 * Run a command on a state with no view. The deletion commands are typed as
 * view commands but only use `state` and `dispatch`; without a view they see
 * no atomic ranges, so the edit rule alone keeps markers whole.
 */
function run(state: EditorState, cmd: StateCommand | Command): EditorState {
  let next = state;
  (cmd as StateCommand)({ state, dispatch: (tr) => (next = tr.state) });
  return next;
}

describe("positions used below", () => {
  it("match the document", () => {
    expect(DOC.indexOf("two")).toBe(30);
    expect(DOC.indexOf("<!--/")).toBe(39);
    expect(DOC.indexOf(" four")).toBe(66);
    expect(DOC.length).toBe(72);
  });
});

describe("typing", () => {
  it("inside an anchor changes only the text", () => {
    const s = user(make(DOC), "input.type", { changes: { from: 33, insert: "X" } });
    expect(text(s)).toBe(`One ${c(T, "twoX three")} four.`);
  });

  it("at a point inside an open marker lands just after it", () => {
    const s = user(make(DOC), "input.type", { changes: { from: 10, insert: "X" }, selection: { anchor: 11 } });
    expect(text(s)).toBe(`One ${c(T, "Xtwo three")} four.`);
    expect(s.selection.main.head).toBe(31);
  });

  it("at a point inside a close marker lands just before it", () => {
    const s = user(make(DOC), "input.type", { changes: { from: 45, insert: "X" } });
    expect(text(s)).toBe(`One ${c(T, "two threeX")} four.`);
  });

  it("over a selection that crosses a pair keeps the marker left behind", () => {
    const s = user(make(DOC), "input.type", { changes: { from: 34, to: 70, insert: "Z" }, selection: { anchor: 35 } });
    expect(text(s)).toBe(`One ${open(T)}two Z${close(T)}r.`);
    expect(s.selection.main.head).toBe(35);
  });

  it("over a selection that starts at an open marker stays inside the thread", () => {
    const s = user(make(DOC), "input.type", { changes: { from: 4, to: 33, insert: "Six" }, selection: { anchor: 7 } });
    expect(text(s)).toBe(`One ${c(T, "Six three")} four.`);
    expect(s.selection.main.head).toBe(33);
  });

  it("over a selection that starts at a close marker stays outside the thread", () => {
    // open 0-26, "a" 26-27, close 27-54, "b" 54-55, "c" 55-56
    const s = user(make(`${c(T, "a")}bc`), "input.type", { changes: { from: 27, to: 55, insert: "X" } });
    expect(text(s)).toBe(`${c(T, "a")}Xc`);
  });

  it("never brings in markers", () => {
    const s = user(make(DOC), "input.type", { changes: { from: 0, insert: `x${c(U, "y")}` } });
    expect(text(s)).toBe(`xy${DOC}`);
  });
});

describe("deleting", () => {
  it("across one marker keeps it and deletes the text on both sides", () => {
    const s = user(make(DOC), "delete.selection", { changes: { from: 2, to: 32 } });
    expect(text(s)).toBe(`On${open(T)}o three${close(T)} four.`);
  });

  it("that cuts into a marker widens to the whole marker, which is kept", () => {
    const s = user(make(DOC), "delete.selection", { changes: { from: 2, to: 10 } });
    expect(text(s)).toBe(`On${c(T, "two three")} four.`);
  });

  it("over a whole pair removes the pair", () => {
    const s = user(make(DOC), "delete.selection", { changes: { from: 4, to: 66 } });
    expect(text(s)).toBe("One  four.");
  });

  it("everything removes every pair and orphan", () => {
    const doc = `${c(T, "a")} b <!--mica:c:${U}--> c ${ins(U, "d")}`;
    const s = user(make(doc), "delete.selection", { changes: { from: 0, to: doc.length } });
    expect(text(s)).toBe("");
  });

  it("of the inner text leaves a point comment", () => {
    const s = user(make(DOC), "delete.selection", { changes: { from: 30, to: 39 } });
    expect(text(s)).toBe(`One ${open(T)}${close(T)} four.`);
  });

  it("with Backspace just after a hidden marker deletes the character before it", () => {
    const start = make(DOC).update({ selection: { anchor: 30 } }).state;
    const s = run(start, deleteCharBackward);
    expect(text(s)).toBe(`One${c(T, "two three")} four.`);
    expect(s.selection.main.head).toBe(3);
  });

  it("with Delete just before a hidden marker deletes the character after it", () => {
    const start = make(DOC).update({ selection: { anchor: 39 } }).state;
    const s = run(start, deleteCharForward);
    expect(text(s)).toBe(`One ${c(T, "two three")}four.`);
  });

  it("with Backspace or Delete over a whole point comment steps over it and keeps the thread", () => {
    // A view's atomic ranges make one Backspace or Delete cover a point's two markers.
    const doc = `ab${c(T, "")}cd`;
    const end = 2 + c(T, "").length;
    const back = user(make(doc), "delete.backward", { changes: { from: 2, to: end }, selection: { anchor: 2 } });
    expect(text(back)).toBe(`a${c(T, "")}cd`);
    expect(back.selection.main.head).toBe(1);
    const fwd = user(make(doc), "delete.forward", { changes: { from: 2, to: end }, selection: { anchor: 2 } });
    expect(text(fwd)).toBe(`ab${c(T, "")}d`);
    expect(fwd.selection.main.head).toBe(2);
  });

  it("over a whole point comment with a selection still removes it", () => {
    const doc = `ab${c(T, "")}cd`;
    const s = user(make(doc), "delete.selection", { changes: { from: 2, to: 2 + c(T, "").length } });
    expect(text(s)).toBe("abcd");
  });

  it("takes a guard with its marker, written as the entity or as the character", () => {
    for (const guard of ["&#8288;", "⁠"]) {
      const doc = `Para.\n${guard}${c(T, "Late")} ship.`;
      const s = user(make(doc), "delete.selection", { changes: { from: 5, to: 8 } });
      expect(text(s)).toBe(`Para.${guard}${c(T, "Late")} ship.`);
    }
  });
});

describe("edits read back from the page", () => {
  // When the browser edits on its own (no key bindings, composition,
  // spellcheck, mobile keyboards), hidden markers are missing from the page,
  // so the change the editor reads back can span them.
  it("a native Backspace at a line start that begins with a guarded comment joins the lines and keeps the comment", () => {
    const doc = `Para.\n\n&#8288;${c(T, "Late")} ship.`;
    const closeEnd = doc.indexOf(" ship");
    const start = make(doc).update({ selection: { anchor: 7 } }).state;
    for (const event of ["input.type", "delete.backward"]) {
      const s = user(start, event, { changes: { from: 6, to: closeEnd, insert: "Late" }, selection: { anchor: 6 } });
      expect(text(s)).toBe(`Para.\n&#8288;${c(T, "Late")} ship.`);
    }
  });

  it("a composition that replaces one letter changes only that letter", () => {
    const start = make(DOC).update({ selection: { anchor: 32 } }).state;
    const s = user(start, "input.type.compose", { changes: { from: 0, to: 72, insert: "One twX three four." } });
    expect(text(s)).toBe(`One ${c(T, "twX three")} four.`);
  });

  it("a spellcheck replacement of the first word of a comment keeps the open marker", () => {
    const start = make(DOC).update({ selection: { anchor: 33 } }).state;
    const s = user(start, "input.type", { changes: { from: 4, to: 33, insert: "too" } });
    expect(text(s)).toBe(`One ${c(T, "too three")} four.`);
  });

  it("a native Delete that removes only a hidden marker deletes the next character instead", () => {
    const start = make(DOC).update({ selection: { anchor: 4 } }).state;
    const s = user(start, "delete.forward", { changes: { from: 4, to: 30 } });
    expect(text(s)).toBe(`One ${c(T, "wo three")} four.`);
  });

  it("typing over a selection that covers a whole pair still removes it", () => {
    const start = make(DOC).update({ selection: { anchor: 0, head: 72 } }).state;
    const s = user(start, "input.type", { changes: { from: 0, to: 72, insert: "X" } });
    expect(text(s)).toBe("X");
  });

  it("paste is not reduced: a pasted replacement of a whole pair removes it", () => {
    const s = user(make(DOC), "input.paste", { changes: { from: 4, to: 66, insert: "two three" } });
    expect(text(s)).toBe("One two three four.");
  });
});

describe("cut and paste", () => {
  it("cut keeps half a pair in place, and markers never reach the clipboard or come back", () => {
    let s = make(DOC);
    const copied = dropMarkers(s.sliceDoc(2, 33));
    expect(copied).toBe("e two");
    s = user(s, "delete.cut", { changes: { from: 2, to: 33 } });
    expect(text(s)).toBe(`On${open(T)} three${close(T)} four.`);
    // A paste of text that still holds markers, as from another program.
    s = user(s, "input.paste", { changes: { from: s.doc.length, insert: `!${c(U, "e two")}` } });
    expect(text(s)).toBe(`On${open(T)} three${close(T)} four.!e two`);
  });

  it("drop is filtered like paste", () => {
    const s = user(make("ab"), "input.drop", { changes: { from: 1, insert: `&#8288;${open(U)}x` } });
    expect(text(s)).toBe("axb");
  });
});

describe("undo and redo", () => {
  it("restore the exact bytes", () => {
    const states: string[] = [];
    let s = make(DOC, history());
    states.push(text(s));
    // Each edit is its own history event; the rule keeps the annotation that says so.
    const own = isolateHistory.of("full");
    s = user(s, "input.type", { changes: { from: 34, to: 70, insert: "Z" }, annotations: own });
    states.push(text(s));
    s = user(s, "delete.selection", { changes: { from: 0, to: s.doc.length }, annotations: own });
    states.push(text(s));
    expect(states[2]).toBe("");
    s = run(s, undo);
    expect(text(s)).toBe(states[1]);
    s = run(s, undo);
    expect(text(s)).toBe(states[0]);
    s = run(s, redo);
    expect(text(s)).toBe(states[1]);
    s = run(s, redo);
    expect(text(s)).toBe(states[2]);
  });
});

describe("transactions the rule leaves alone", () => {
  it("host edits with no user event", () => {
    const s = make(DOC).update({ changes: { from: 4, to: 30 } }).state;
    expect(text(s)).toBe(`One two three${close(T)} four.`);
  });
});

describe("moves", () => {
  it("a line move that would split a pair is refused", () => {
    const doc = `a ${open(T)}b\nc${close(T)} d\ne`;
    const start = make(doc).update({ selection: { anchor: doc.length } }).state;
    const s = run(start, moveLineUp);
    expect(text(s)).toBe(doc);
  });

  it("a line move that carries a whole pair goes through", () => {
    const doc = `x\ny ${c(T, "z")}`;
    const start = make(doc).update({ selection: { anchor: doc.length } }).state;
    const s = run(start, moveLineUp);
    expect(text(s)).toBe(`y ${c(T, "z")}\nx`);
  });

  it("copying a line does not copy its markers", () => {
    const doc = `y ${c(T, "z")}`;
    const start = make(doc).update({ selection: EditorSelection.cursor(0) }).state;
    const s = run(start, copyLineDown);
    expect(text(s)).toBe(`y z\n${doc}`);
  });
});

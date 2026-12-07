// SPDX-License-Identifier: MIT
import { Compartment, EditorState } from "@codemirror/state";
import type { Decoration } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { decorationField } from "../src/decorations.js";
import { aquamark, threadStatus, type ThreadStatus } from "../src/index.js";
import { T, U, c, close, del, ins, make, open } from "./helpers.js";

interface Seen {
  from: number;
  to: number;
  cls: string;
  widget: boolean;
}

function seen(state: EditorState): Seen[] {
  const out: Seen[] = [];
  state.field(decorationField).between(0, state.doc.length, (from, to, deco: Decoration) => {
    const spec = deco.spec as { class?: string; widget?: { className: string } };
    out.push({ from, to, cls: spec.class ?? spec.widget?.className ?? "", widget: !!spec.widget });
  });
  return out;
}

describe("decorations", () => {
  const doc = `A ${c(T, "note")} and ${del(U, "old")}${ins(U, "new")}.`;

  it("hide every paired marker and mark comment and suggestion text", () => {
    const s = make(doc);
    const d = seen(s);
    const hidden = d.filter((x) => x.cls === "" && !x.widget);
    expect(hidden.map((x) => doc.slice(x.from, x.to))).toEqual([open(T), close(T), `<!--mica:s-:${U}-->`, `<!--/mica:s:${U}-->`, `<!--mica:s+:${U}-->`, `<!--/mica:s:${U}-->`]);
    const marked = d.filter((x) => x.cls !== "");
    expect(marked.map((x) => [doc.slice(x.from, x.to), x.cls])).toEqual([
      ["note", "am-anchor"],
      ["old", "am-delete"],
      ["new", "am-insert"],
    ]);
  });

  it("hide a guard with its marker", () => {
    for (const guard of ["&#8288;", "⁠"]) {
      const text = `Para.\n${guard}${c(T, "Late")} ship.`;
      const hidden = seen(make(text)).filter((x) => x.cls === "");
      expect(text.slice(hidden[0]?.from, hidden[0]?.to)).toBe(guard + open(T));
    }
  });

  it("draw an empty comment pair as one point widget", () => {
    const text = `a${c(T, "")}b`;
    const d = seen(make(text));
    expect(d).toEqual([{ from: 1, to: text.length - 1, cls: "am-point", widget: true }]);
  });

  it("leave orphans visible and mark them", () => {
    const text = `a <!--mica:c:${T}--> b`;
    const d = seen(make(text));
    expect(d).toEqual([{ from: 2, to: 2 + open(T).length, cls: "am-orphan", widget: false }]);
  });

  it("mark the selected thread", () => {
    const s = make(doc).update({ selection: { anchor: doc.indexOf("note") + 1 } }).state;
    expect(seen(s).find((x) => x.cls.startsWith("am-anchor"))?.cls).toBe("am-anchor am-anchor-selected");
    const t = s.update({ selection: { anchor: doc.indexOf("new") } }).state;
    expect(seen(t).find((x) => x.cls.startsWith("am-anchor"))?.cls).toBe("am-anchor");
    expect(seen(t).find((x) => x.cls.startsWith("am-insert"))?.cls).toBe("am-insert am-anchor-selected");
  });

  it("follow the host's status, and redraw when it is reconfigured", () => {
    const status = new Compartment();
    const answer = (value: ThreadStatus) => (token: string) => (token === T || token === U ? value : undefined);
    const s = EditorState.create({ doc, extensions: [aquamark(), status.of(threadStatus.of(answer("open")))] });
    expect(seen(s).find((x) => x.cls.includes("anchor"))?.cls).toBe("am-anchor");
    const t = s.update({ effects: status.reconfigure(threadStatus.of(answer("resolved"))) }).state;
    expect(seen(t).find((x) => x.cls.includes("anchor"))?.cls).toBe("am-anchor-resolved");
    expect(seen(t).find((x) => x.cls.includes("insert"))?.cls).toBe("am-insert am-resolved");
  });

  it("never change the document", () => {
    const s = make(doc);
    expect(s.sliceDoc(0, s.doc.length)).toBe(doc);
  });
});

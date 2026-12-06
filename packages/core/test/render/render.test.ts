// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import {
  alerts,
  checkChart,
  classifyFence,
  footnotes,
  isPageBreak,
  mathSpans,
  mendTableBreaks,
  profile,
  tableTasks,
} from "../../src/render/index.js";

describe("classifyFence", () => {
  it("draws only exact info strings", () => {
    expect(classifyFence("math")).toBe("math");
    expect(classifyFence("mermaid")).toBe("mermaid");
    expect(classifyFence("vega-lite")).toBe("vega-lite");
    expect(classifyFence("wirelith")).toBe("wirelith");
    expect(classifyFence("mica-recipe")).toBe("mica-recipe");
    expect(classifyFence("mathematica")).toBe("code");
    expect(classifyFence("Math")).toBe("code");
    expect(classifyFence("")).toBe("code");
  });
});

describe("mathSpans offsets", () => {
  const range = (doc: string): string[] => mathSpans(doc).map((s) => doc.slice(s.contentStart, s.contentEnd));

  it("inline content is exactly the tex", () => {
    const doc = "Lift is $\\frac{a}{b}$ today.";
    const [span] = mathSpans(doc);
    expect(span).toMatchObject({ kind: "inline", tex: "\\frac{a}{b}" });
    expect(doc.slice(span!.start, span!.end)).toBe("$\\frac{a}{b}$");
    expect(doc.slice(span!.contentStart, span!.contentEnd)).toBe(span!.tex);
  });

  it("single-line display", () => {
    const doc = "Before.\n\n$$x + y = 2$$\n\nAfter.";
    const [span] = mathSpans(doc);
    expect(span!.tex).toBe("x + y = 2");
    expect(doc.slice(span!.start, span!.end)).toBe("$$x + y = 2$$");
    expect(range(doc)).toEqual(["x + y = 2"]);
  });

  it("display from just past the opening $$ to the content's last character", () => {
    expect(range("$$\n\\text{lift} = \\frac{a}{b}\n$$")).toEqual(["\n\\text{lift} = \\frac{a}{b}"]);
    expect(range("> $$\n> E = mc^2\n> $$")).toEqual(["\n> E = mc^2"]);
  });

  it("math fence spans the whole fence", () => {
    const doc = "Intro\n\n```math\na^2\n```\n";
    const [span] = mathSpans(doc);
    expect(span).toMatchObject({ kind: "display", tex: "a^2" });
    expect(doc.slice(span!.start, span!.end)).toBe("```math\na^2\n```");
    expect(doc.slice(span!.contentStart, span!.contentEnd)).toBe("\na^2");
  });

  it("keeps prices as text", () => {
    expect(mathSpans("Plans cost $5 and $10 a month.")).toEqual([]);
  });

  it("stays fast on a long paragraph of unclosed dollars", () => {
    const doc = "$5 ".repeat(50000);
    const t0 = Date.now();
    expect(mathSpans(doc)).toEqual([]);
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});

describe("alerts and footnotes", () => {
  it("one entry per quote, nested included", () => {
    expect(alerts("> [!NOTE]\n> a\n\n> > [!TIP]\n> > b\n\n> plain\n")).toEqual(["note", null, "tip", null]);
  });

  it("footnotes by first reference", () => {
    expect(footnotes("A[^b] and [^a] and [^z].\n\n[^a]: one\n[^b]: two\n[^c]: three\n")).toEqual({
      order: ["b", "a"],
      undefined: ["z"],
      unused: ["c"],
    });
  });
});

describe("tableTasks", () => {
  it("one entry per table, padded to the header width", () => {
    expect(tableTasks("| a | b |\n|---|---|\n| [x] |\n\n| c |\n|---|\n| [ ] note |\n")).toEqual([
      [
        [null, null],
        [true, null],
      ],
      [[null], [false]],
    ]);
  });
});

describe("checkChart", () => {
  it("fills the message for invalid JSON", () => {
    expect(checkChart('{\n  "mark": tru\n}')).toEqual({
      ok: false,
      violation: "invalid_json",
      message: "Chart: JSON error at line 2, column 11.",
      line: 2,
      column: 11,
    });
  });

  it("rejects a top-level array and accepts a small inline chart", () => {
    expect(checkChart("[]")).toMatchObject({ ok: false, violation: "not_object" });
    expect(checkChart('{"data": {"values": [{"a": 1}]}, "mark": "bar"}')).toEqual({ ok: true });
  });

  it("reports very deep nesting as a JSON error instead of overflowing", () => {
    expect(checkChart(`{"a": ${"[".repeat(5000)}${"]".repeat(5000)}}`)).toMatchObject({ violation: "invalid_json" });
  });

  it("checks size in bytes", () => {
    const pad = "é".repeat(51200);
    expect(checkChart(`{"a": "${pad}"}`)).toMatchObject({ violation: "too_large" });
  });
});

describe("mendTableBreaks", () => {
  it("separates a paragraph the agent wrote under a table", () => {
    expect(
      mendTableBreaks({ before: "", replaced: "", agent: "| a |\n|---|\n| 1 |\nText", after: "" }),
    ).toEqual({ text: "| a |\n|---|\n| 1 |\n\nText", tables: 1 });
  });

  it("keeps a blank quote line inside a block quote", () => {
    expect(
      mendTableBreaks({ before: "", replaced: "", agent: "> | a |\n> |---|\n> Text", after: "" }),
    ).toEqual({ text: "> | a |\n> |---|\n>\n> Text", tables: 1 });
  });
});

describe("isPageBreak and profile", () => {
  it("recognises a lone \\pagebreak line", () => {
    expect(isPageBreak("\\pagebreak")).toBe(true);
    expect(isPageBreak("  \\pagebreak  ")).toBe(true);
    expect(isPageBreak("\\pagebreak now")).toBe(false);
  });

  it("profiles a document", () => {
    const doc = [
      "# Report",
      "",
      "```vega-lite",
      '{"data": {"url": "x.json"}, "mark": "bar"}',
      "```",
      "",
      "```mermaid",
      "graph TD",
      "```",
      "",
      "\\pagebreak",
      "",
      "> [!WARNING]",
      "> Rate is $r$.[^1]",
      "",
      "[^1]: Estimated.",
      "",
      "```",
      "\\pagebreak",
      "```",
    ].join("\n");
    const report = profile(doc);
    expect(report.fences).toEqual([
      {
        line: 3,
        info: "vega-lite",
        class: "vega-lite",
        chart: {
          ok: false,
          violation: "url",
          message: "Chart: data must be inline (data.values); a renderer never fetches a url.",
        },
      },
      { line: 7, info: "mermaid", class: "mermaid" },
      { line: 18, info: "", class: "code" },
    ]);
    expect(report.pageBreaks).toEqual([11]);
    expect(report.alerts).toEqual(["warning"]);
    expect(report.footnotes).toEqual({ order: ["1"], undefined: [], unused: [] });
    expect(report.math.map((s) => s.tex)).toEqual(["r"]);
    expect(report.tableTasks).toEqual([]);
  });
});

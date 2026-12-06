// SPDX-License-Identifier: MIT
/** Placement around math, using the rendering profile's math scanner. */
import { describe, expect, it } from "vitest";
import { accept, shape, strip } from "../../src/markers/index.js";
import { PlacementError, addComment, addSuggestion, anchorRange, suggestionRange } from "../../src/placement/index.js";
import type { Range } from "../../src/types.js";

const T = "MathTok3n_";

function sel(doc: string, select: string, point = false): Range {
  const start = doc.indexOf(select);
  if (start < 0) throw new Error("fixture selection not found");
  return { start, end: point ? start : start + select.length };
}
const anchorText = (doc: string, select: string): string => {
  const r = anchorRange(doc, sel(doc, select));
  return doc.slice(r.start, r.end);
};

const DOC = [
  "Yield per tray is $\\frac{b}{t}$ for the Larkspur ovens.",
  "",
  "Rolls cost $3 and $4 each.",
  "",
  "$$",
  "h = k \\cdot t",
  "$$",
  "",
  "```math",
  "w = 2r",
  "```",
  "",
  "Done.",
].join("\n");

describe("anchorRange and math", () => {
  it("grows over inline math and moves a point before its dollar", () => {
    expect(anchorText(DOC, "frac{b")).toBe("$\\frac{b}{t}$");
    const r = anchorRange(DOC, sel(DOC, "{t}", true));
    expect(r.start).toBe(DOC.indexOf("$\\frac"));
    expect(r.end).toBe(r.start);
  });

  it("leaves prices alone", () => {
    expect(anchorText(DOC, "$3 and $4")).toBe("$3 and $4");
  });

  it("snaps a range in display math to its content", () => {
    expect(anchorText(DOC, "k \\cdot")).toBe("\nh = k \\cdot t");
    expect(anchorText(DOC, "$$\nh = k \\cdot t\n$$")).toBe("\nh = k \\cdot t");
  });

  it("moves only an end that falls in display math", () => {
    expect(anchorText(DOC, "each.\n\n$$\nh =")).toBe("each.\n\n$$\nh = k \\cdot t");
  });

  it("snaps a range in a math fence to its content", () => {
    expect(anchorText(DOC, "2r")).toBe("w = 2r");
    expect(anchorText(DOC, "```math\nw = 2r\n```")).toBe("w = 2r");
  });

  it("keeps a point inside display content, and moves one on a delimiter line inside", () => {
    const inside = anchorRange(DOC, sel(DOC, "k \\cdot", true));
    expect(inside.start).toBe(DOC.indexOf("k \\cdot"));
    const onDelimiter = anchorRange(DOC, sel(DOC, "$$\nh", true));
    expect(onDelimiter.start).toBe(DOC.indexOf("$$\nh") + 2);
  });

  it("works with CRLF line endings", () => {
    const crlf = "Before.\r\n\r\n$$\r\na + b\r\n$$\r\n\r\nAfter.";
    expect(anchorText(crlf, "+ b")).toBe("\r\na + b");
  });
});

describe("writing markers around math", () => {
  it("puts a comment inside display content and stays byte-clean", () => {
    const out = addComment(DOC, sel(DOC, "cdot"), T);
    expect(out.text.slice(out.range.start, out.range.end)).toBe("\nh = k \\cdot t");
    expect(strip(out.text)).toBe(DOC);
  });

  it("puts a comment inside a math fence's content", () => {
    const out = addComment(DOC, sel(DOC, "```math\nw = 2r\n```"), T);
    expect(out.text).toContain(`\`\`\`math\n<!--mica:c:${T}-->w = 2r<!--/mica:c:${T}-->\n\`\`\``);
    expect(strip(out.text)).toBe(DOC);
  });

  it("widens a suggestion over inline math", () => {
    const r = suggestionRange(DOC, sel(DOC, "{b}"));
    expect(DOC.slice(r.start, r.end)).toBe("$\\frac{b}{t}$");
    const out = addSuggestion(DOC, sel(DOC, "{b}"), "{c}", T);
    expect(shape(out.text, T)).toEqual({ kind: "replace", deleted: "$\\frac{b}{t}$", inserted: "$\\frac{c}{t}$" });
    expect(accept(out.text, T)).toBe(DOC.replace("{b}", "{c}"));
  });

  it("allows a suggestion in a math fence's content but not on its fence lines", () => {
    const out = addSuggestion(DOC, sel(DOC, "2r"), "3r", T);
    expect(accept(out.text, T)).toBe(DOC.replace("2r", "3r"));
    expect(() => addSuggestion(DOC, sel(DOC, "```math"), "```", T)).toThrow(PlacementError);
  });
});

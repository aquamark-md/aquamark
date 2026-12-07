// SPDX-License-Identifier: MIT
/**
 * Tables inside block quotes (spec 5, rule 1): the quote markers are not
 * part of the table, and a marker never lands in its pipes or delimiter row.
 */
import { describe, expect, it } from "vitest";
import { accept, strip } from "../../src/markers/index.js";
import { PlacementError, addComment, addSuggestion, anchorRange } from "../../src/placement/index.js";
import { AquaMarkError, type PlacementRefusal, type Range } from "../../src/types.js";

const T = "Qu0teTok3n";

function sel(doc: string, select: string, point = false): Range {
  const start = doc.indexOf(select);
  if (start < 0) throw new Error("fixture selection not found");
  return { start, end: point ? start : start + select.length };
}

const anchorText = (doc: string, select: string): string => {
  const r = anchorRange(doc, sel(doc, select));
  return doc.slice(r.start, r.end);
};

function refusal(fn: () => unknown): PlacementRefusal | string {
  try {
    fn();
  } catch (err) {
    if (err instanceof PlacementError) return err.reason;
    if (err instanceof AquaMarkError) return `error:${err.code}`;
    throw err;
  }
  return "none";
}

const QUOTED = [
  "Pick a plan for the Larkspur bakery.",
  "",
  "> | Plan | Price | Notes |",
  "> |:---|---:|---|",
  "> | Basic | 4 | `flour` only |",
  "> | Full | 9 | escaped \\| pipe |",
  "",
  "After the table.",
].join("\n");

const NESTED = [
  "> Prices for the bakery:",
  ">",
  ">> | Plan | Price |",
  ">> |---|---|",
  ">> | Basic | 4 |",
  ">> | Full | 9 |",
  "",
  "After the table.",
].join("\n");

describe("anchorRange: tables inside block quotes", () => {
  it("leaves a range inside one cell alone", () => {
    expect(anchorText(QUOTED, "Basic")).toBe("Basic");
    expect(anchorText(QUOTED, "escaped \\| pipe")).toBe("escaped \\| pipe");
  });

  it("shrinks a range across cells to the cell it starts in", () => {
    expect(anchorText(QUOTED, "Basic | 4")).toBe("Basic");
    expect(anchorText(QUOTED, "4 | `flour` only |\n> | Full")).toBe("4");
    expect(anchorText(NESTED, "Basic | 4")).toBe("Basic");
  });

  it("lands a whole row, with or without its quote markers, in its first cell", () => {
    expect(anchorText(QUOTED, "| Full | 9 | escaped \\| pipe |")).toBe("Full");
    expect(anchorText(QUOTED, "> | Full | 9 | escaped \\| pipe |")).toBe("Full");
    expect(anchorText(NESTED, ">> | Full | 9 |")).toBe("Full");
  });

  it("moves a point on a row's quote marker into its first cell", () => {
    const at = QUOTED.indexOf("> | Basic");
    const r = anchorRange(QUOTED, { start: at, end: at });
    expect(r.start).toBe(QUOTED.indexOf("Basic"));
  });

  it("moves a start in the delimiter row to the next row's first cell", () => {
    expect(anchorText(QUOTED, ":---|---:|---|\n> | Basic")).toBe("Basic");
  });

  it("ends a range from outside before the table", () => {
    expect(anchorText(QUOTED, "bakery.\n\n> | Plan")).toBe("bakery.");
  });

  it("leaves blank quote lines out of a range that ends before the table", () => {
    expect(anchorText(NESTED, "bakery:\n>\n>> | Plan")).toBe("bakery:");
    const d = "> Notes.\n> \n>\n> | a | b |\n> |---|---|\n> | 1 | 2 |";
    expect(anchorText(d, "Notes.\n> \n>\n> | a")).toBe("Notes.");
  });

  it("finds a table right under a quoted paragraph", () => {
    const d = "> The rota for the week.\n> | Day | Shift |\n> |---|---|\n> | Mon | Early |";
    expect(anchorText(d, "week.\n> | Day")).toBe("week.");
    expect(anchorText(d, "Mon | Early")).toBe("Mon");
  });

  it("keeps a range that encloses the whole table", () => {
    const select = QUOTED.slice(QUOTED.indexOf("bakery"), QUOTED.indexOf(" the table"));
    expect(anchorText(QUOTED, select)).toBe(select);
  });

  it("grows over a code span inside a cell", () => {
    expect(anchorText(QUOTED, "lou")).toBe("`flour`");
  });

  it("works with no space after the quote marker, without outer pipes and with CRLF", () => {
    expect(anchorText(">| Item | Owner |\n>|---|---|\n>| Oven | Mara Quell |", "Oven | Mara")).toBe("Oven");
    const d = "> Plan | Price\r\n> --- | ---\r\n> Basic | 4\r\n> Full | 9\r\n";
    expect(anchorText(d, "Basic | 4")).toBe("Basic");
    expect(anchorText(d, "4\r\n> Full")).toBe("4");
  });

  it("ends the table at a line with other quote markers", () => {
    const d = "> | a | b |\n> |---|---|\n> | 1 | 2 |\nnot a row | x\n\n> | c | d |\n> |---|---|\n>> deeper | y";
    expect(anchorText(d, "row | x")).toBe("row | x");
    expect(anchorText(d, "deeper | y")).toBe("deeper | y");
    expect(anchorText(d, "1 | 2")).toBe("1");
  });

  it("does not take a header and a delimiter row at different depths for a table", () => {
    const d = "> | a | b |\n>> |---|---|\n>> | 1 | 2 |";
    expect(anchorText(d, "a | b")).toBe("a | b");
    expect(anchorText(d, "1 | 2")).toBe("1 | 2");
  });

  it("ends the table at a blank quote line", () => {
    const d = "> | a | b |\n> |---|---|\n> | 1 | 2 |\n>\n> after | z";
    expect(anchorText(d, "after | z")).toBe("after | z");
  });

  it("does not find a table inside a quoted fence", () => {
    const d = "> ```\n> | a | b |\n> |---|---|\n> | c | d |\n> ```\n";
    expect(anchorText(d, "a | b")).toBe("a | b");
  });
});

describe("addComment: tables inside block quotes", () => {
  it("places a comment inside one cell", () => {
    const out = addComment(QUOTED, sel(QUOTED, "Basic | 4"), T);
    expect(out.text).toContain(`> | <!--mica:c:${T}-->Basic<!--/mica:c:${T}--> | 4 |`);
    expect(strip(out.text)).toBe(QUOTED);
  });

  it("places a comment for a whole row in its first cell", () => {
    const out = addComment(NESTED, sel(NESTED, ">> | Full | 9 |"), T);
    expect(out.text).toContain(`>> | <!--mica:c:${T}-->Full<!--/mica:c:${T}--> | 9 |`);
    expect(strip(out.text)).toBe(NESTED);
  });

  it("closes a comment from outside the table before it, never on a blank quote line", () => {
    const out = addComment(NESTED, sel(NESTED, "bakery:\n>\n>> | Plan"), T);
    expect(out.text).toContain(`bakery:<!--/mica:c:${T}-->\n>\n>> | Plan`);
    expect(strip(out.text)).toBe(NESTED);
  });

  it("refuses when a marker would open a quoted row without a leading pipe", () => {
    const doc = "> Plan | Price\n> --- | ---\n> Basic | 4";
    expect(refusal(() => addComment(doc, sel(doc, "Basic"), T))).toBe("table_structure");
    expect(addComment(doc, sel(doc, "4"), T).text).toBe(`> Plan | Price\n> --- | ---\n> Basic | <!--mica:c:${T}-->4<!--/mica:c:${T}-->`);
  });
});

describe("addSuggestion: tables inside block quotes", () => {
  it("refuses an edit across or breaking the table", () => {
    expect(refusal(() => addSuggestion(QUOTED, sel(QUOTED, "Basic | 4"), "x", T))).toBe("table_structure");
    expect(refusal(() => addSuggestion(QUOTED, sel(QUOTED, "bakery.\n\n> | Plan"), "x", T))).toBe("table_structure");
    expect(refusal(() => addSuggestion(QUOTED, sel(QUOTED, "|:---|"), "|---|", T))).toBe("table_structure");
    expect(refusal(() => addSuggestion(QUOTED, sel(QUOTED, "Basic"), "a | b", T))).toBe("table_structure");
    expect(refusal(() => addSuggestion(QUOTED, sel(QUOTED, "Basic"), "a\n> b", T))).toBe("table_structure");
    expect(refusal(() => addSuggestion(NESTED, sel(NESTED, "Full | 9"), "Whole", T))).toBe("table_structure");
  });

  it("refuses a marker that would open a quoted row without a leading pipe", () => {
    const doc = "> Plan | Price\n> --- | ---\n> Basic | 4";
    expect(refusal(() => addSuggestion(doc, sel(doc, "Basic"), "Starter", T))).toBe("table_structure");
  });

  it("writes an edit inside one cell", () => {
    const ok = addSuggestion(QUOTED, sel(QUOTED, "Basic"), "Starter \\| lite", T);
    expect(accept(ok.text, T)).toBe(QUOTED.replace("Basic", "Starter \\| lite"));
    const nested = addSuggestion(NESTED, sel(NESTED, "9"), "12", T);
    expect(accept(nested.text, T)).toBe(NESTED.replace("| 9 |", "| 12 |"));
  });
});

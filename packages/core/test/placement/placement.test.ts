// SPDX-License-Identifier: MIT
/**
 * Placement without math. The documents here hold fewer than two dollar
 * signs, so no math scan is involved; math placement is in math.test.ts.
 */
import { describe, expect, it } from "vitest";
import { accept, reject, scan, shape, strip } from "../../src/markers/index.js";
import {
  PlacementError,
  addComment,
  addMissingGuards,
  addSuggestion,
  anchorRange,
  suggestionRange,
  unguardedMarkers,
} from "../../src/placement/index.js";
import { AquaMarkError, type PlacementRefusal, type Range } from "../../src/types.js";

const T = "Pl4ceTok3n";
const U = "0therT0ken";

/** The range of the first occurrence of `select` (or a point at its start). */
function sel(doc: string, select: string, point = false): Range {
  const start = doc.indexOf(select);
  if (start < 0) throw new Error("fixture selection not found");
  return { start, end: point ? start : start + select.length };
}

const anchorText = (doc: string, select: string): string => {
  const r = anchorRange(doc, sel(doc, select));
  return doc.slice(r.start, r.end);
};
const suggestText = (doc: string, select: string, point = false): string => {
  const r = suggestionRange(doc, sel(doc, select, point));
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

const TABLE = [
  "Pick a plan for the Larkspur bakery.",
  "",
  "| Plan | Price | Notes |",
  "|:---|---:|---|",
  "| Basic | 4 | `flour` only |",
  "| Full | 9 | escaped \\| pipe |",
  "",
  "After the table.",
].join("\n");

describe("anchorRange: code spans and other inline constructs", () => {
  const doc = "Run `bake --all` then [the guide](docs/guide.md) and <!-- aside --> or https://bakery.example/menu.";

  it("grows a range that cuts a code span", () => {
    expect(anchorText(doc, "--all` then")).toBe("`bake --all` then");
    expect(anchorText(doc, "Run `bake")).toBe("Run `bake --all`");
  });

  it("moves a point inside a code span before its backticks", () => {
    const r = anchorRange(doc, sel(doc, "ake --", true));
    expect(r).toEqual({ start: doc.indexOf("`"), end: doc.indexOf("`") });
  });

  it("leaves a point at a span's first backtick alone", () => {
    const at = doc.indexOf("`");
    expect(anchorRange(doc, { start: at, end: at })).toEqual({ start: at, end: at });
  });

  it("keeps a range inside a link's label", () => {
    expect(anchorText(doc, "guide](")).toBe("guide](docs/guide.md)");
    expect(anchorText(doc, "the guide")).toBe("the guide");
  });

  it("grows a range that cuts a link's destination, an HTML comment or a URL", () => {
    expect(anchorText(doc, "guide.md")).toBe("[the guide](docs/guide.md)");
    expect(anchorText(doc, "aside")).toBe("<!-- aside -->");
    expect(anchorText(doc, "menu")).toBe("https://bakery.example/menu");
  });

  it("does not see code spans across a blank line or inside a fence", () => {
    const d = "one `open\n\nclose` two\n\n```\nnot `a span` here\n```\n";
    expect(anchorText(d, "open")).toBe("open");
    expect(anchorText(d, "a sp")).toBe("a sp");
  });

  it("finds a code span across a line break", () => {
    const d = "start `multi\nline` end";
    expect(anchorText(d, "start `mul")).toBe("start `multi\nline`");
  });

  it("treats an escaped backtick as text", () => {
    const d = "a \\`not code` here";
    expect(anchorText(d, "not")).toBe("not");
  });

  it("clamps a range outside the document", () => {
    expect(anchorRange("abc", { start: -4, end: 99 })).toEqual({ start: 0, end: 3 });
    expect(anchorRange("abc", { start: 2, end: 1 })).toEqual({ start: 2, end: 2 });
  });

  it("moves ends out of an existing marker", () => {
    const d = `x <!--mica:c:${U}-->word<!--/mica:c:${U}--> y`;
    const inside = d.indexOf("mica:c:");
    const r = anchorRange(d, { start: inside, end: d.indexOf("word") + 2 });
    expect(d.slice(r.start, r.end)).toBe("wo");
  });
});

describe("anchorRange: fenced code blocks", () => {
  const doc = "Intro.\n\n```sh\nbake --all\n```\n\nOutro.";

  it("leaves a range inside a fence's content unchanged", () => {
    expect(anchorText(doc, "bake --all")).toBe("bake --all");
  });

  it("leaves a range that wraps a whole fence unchanged", () => {
    expect(anchorText(doc, "Intro.\n\n```sh\nbake --all\n```\n\nOutro")).toBe("Intro.\n\n```sh\nbake --all\n```\n\nOutro");
  });
});

describe("anchorRange: tables", () => {
  it("leaves a range inside one cell alone", () => {
    expect(anchorText(TABLE, "Basic")).toBe("Basic");
  });

  it("shrinks a range across cells to the cell it starts in", () => {
    expect(anchorText(TABLE, "Basic | 4")).toBe("Basic");
    expect(anchorText(TABLE, "4 | `flour` only |\n| Full")).toBe("4");
  });

  it("lands a whole row in its first cell", () => {
    expect(anchorText(TABLE, "| Full | 9 | escaped \\| pipe |")).toBe("Full");
  });

  it("does not split a cell at an escaped pipe", () => {
    expect(anchorText(TABLE, "escaped \\| pipe")).toBe("escaped \\| pipe");
  });

  it("moves a start in the delimiter row to the next row's first cell", () => {
    expect(anchorText(TABLE, ":---|---:|---|\n| Basic")).toBe("Basic");
  });

  it("ends a range from outside before the table", () => {
    expect(anchorText(TABLE, "bakery.\n\n| Plan")).toBe("bakery.");
  });

  it("keeps a range that encloses the whole table", () => {
    const select = TABLE.slice(TABLE.indexOf("bakery"), TABLE.indexOf(" the table"));
    expect(anchorText(TABLE, select)).toBe(select);
  });

  it("grows over a code span inside a cell", () => {
    expect(anchorText(TABLE, "lou")).toBe("`flour`");
  });

  it("moves a point on a pipe into the next cell", () => {
    const at = TABLE.indexOf("| Basic");
    const r = anchorRange(TABLE, { start: at, end: at });
    expect(r.start).toBe(TABLE.indexOf("Basic"));
  });

  it("works on tables with CRLF line endings and without outer pipes", () => {
    const d = "Plan | Price\r\n--- | ---\r\nBasic | 4\r\nFull | 9\r\n";
    expect(anchorText(d, "Basic | 4")).toBe("Basic");
    expect(anchorText(d, "4\r\nFull")).toBe("4");
  });

  it("does not find a table inside a fence", () => {
    const d = "```\n| a | b |\n|---|---|\n| c | d |\n```\n";
    expect(anchorText(d, "a | b")).toBe("a | b");
  });
});

describe("suggestionRange", () => {
  it("takes an image inside a link whole", () => {
    const d = "See [![logo](logo.png)](https://bakery.example) now.";
    expect(suggestText(d, "logo.png")).toBe("[![logo](logo.png)](https://bakery.example)");
  });

  it("widens a link with nested brackets and parentheses", () => {
    const d = "Read [the [old] plan](plan_(v2).md) today.";
    expect(suggestText(d, "v2")).toBe("[the [old] plan](plan_(v2).md)");
  });

  it("leaves a URL's closing parenthesis outside when it is unbalanced", () => {
    const d = "(see https://bakery.example/menu)";
    expect(suggestText(d, "menu")).toBe("https://bakery.example/menu");
  });

  it("widens a www. URL and an email autolink", () => {
    expect(suggestText("Go to www.bakery.example/a today", "bakery")).toBe("www.bakery.example/a");
    expect(suggestText("Mail <orders@bakery.example> now", "orders")).toBe("<orders@bakery.example>");
  });

  it("does not widen a URL in the middle of a word", () => {
    expect(suggestText("xhttps://bakery.example", "bakery")).toBe("bakery");
  });

  it("widens a range touching two tokens over both", () => {
    const d = "`one` and `two`";
    expect(suggestText(d, "ne` and `t")).toBe("`one` and `two`");
  });

  it("leaves a range ending at a token's first character alone", () => {
    const d = "Back to [Map](map.md)";
    expect(suggestText(d, "to ")).toBe("to ");
  });

  it("handles non-ASCII text", () => {
    const d = "Café [Grüße](grüße.md) 🌍";
    expect(suggestText(d, "üße.md")).toBe("[Grüße](grüße.md)");
  });

  it("ignores links inside a fence", () => {
    const d = "```\n[a](b.md)\n```";
    expect(suggestText(d, "b.md")).toBe("b.md");
  });
});

describe("addComment", () => {
  it("wraps the anchored range and stays byte-clean", () => {
    const doc = "# Notes\r\n\r\nThe crème brûlée needs `torch` time.\r\n";
    const out = addComment(doc, sel(doc, "orch"), T);
    expect(out.token).toBe(T);
    expect(out.text.slice(out.range.start, out.range.end)).toBe("`torch`");
    expect(out.text).toBe(doc.replace("`torch`", `<!--mica:c:${T}-->\`torch\`<!--/mica:c:${T}-->`));
    expect(strip(out.text)).toBe(doc);
  });

  it("writes a point comment", () => {
    const doc = "abc def";
    const out = addComment(doc, { start: 3, end: 3 }, T);
    expect(out.text).toBe(`abc<!--mica:c:${T}--><!--/mica:c:${T}--> def`);
    expect(out.range).toEqual({ start: 3 + `<!--mica:c:${T}-->`.length, end: 3 + `<!--mica:c:${T}-->`.length });
    expect(scan(out.text).segments[0]?.inner).toBe("");
  });

  it("nests inside and around other markers", () => {
    const doc = `one <!--mica:s+:${U}-->two<!--/mica:s:${U}--> three`;
    const out = addComment(doc, { start: 0, end: doc.length }, T);
    expect(strip(out.text)).toBe("one two three");
    expect(scan(out.text).tokens).toEqual([T, U]);
  });

  it("guards an open marker at the start of a paragraph and leaves it there", () => {
    const doc = "First paragraph.\n\nSecond paragraph.";
    const out = addComment(doc, sel(doc, "Second"), T);
    expect(out.text).toBe(`First paragraph.\n\n&#8288;<!--mica:c:${T}-->Second<!--/mica:c:${T}--> paragraph.`);
    expect(out.text.slice(out.range.start, out.range.end)).toBe("Second");
    expect(strip(out.text)).toBe(doc);
  });

  it("guards an open marker at a list item's or quote's first character", () => {
    const list = "- one\n- two";
    expect(addComment(list, sel(list, "two"), T).text).toBe(`- one\n- &#8288;<!--mica:c:${T}-->two<!--/mica:c:${T}-->`);
    const ordered = "1. one\n2) two";
    expect(addComment(ordered, sel(ordered, "two"), T).text).toBe(`1. one\n2) &#8288;<!--mica:c:${T}-->two<!--/mica:c:${T}-->`);
    const quote = "> one\n>\n> two";
    expect(addComment(quote, sel(quote, "two"), T).text).toBe(`> one\n>\n> &#8288;<!--mica:c:${T}-->two<!--/mica:c:${T}-->`);
    const nested = "> - one\n>   two";
    expect(addComment(nested, sel(nested, "two"), T).text).toBe(`> - one\n>   &#8288;<!--mica:c:${T}-->two<!--/mica:c:${T}-->`);
  });

  it("leaves a hard break's trailing spaces and backslash on the line before", () => {
    const spaces = "line one  \nline two";
    expect(addComment(spaces, sel(spaces, "line two"), T).text).toBe(`line one  \n&#8288;<!--mica:c:${T}-->line two<!--/mica:c:${T}-->`);
    const slash = "line one\\\nline two";
    expect(addComment(slash, sel(slash, "line two"), T).text).toBe(`line one\\\n&#8288;<!--mica:c:${T}-->line two<!--/mica:c:${T}-->`);
  });

  it("guards the marker after a fence instead of using a blank line", () => {
    const doc = "```\ncode\n```\n\nText here.";
    const out = addComment(doc, sel(doc, "Text"), T);
    expect(out.text).toBe(`\`\`\`\ncode\n\`\`\`\n\n&#8288;<!--mica:c:${T}-->Text<!--/mica:c:${T}--> here.`);
    expect(strip(out.text)).toBe(doc);
  });

  it("guards the marker at the very start of a document", () => {
    const doc = "Start here.";
    const out = addComment(doc, sel(doc, "Start"), T);
    expect(out.text).toBe(`&#8288;<!--mica:c:${T}-->Start<!--/mica:c:${T}--> here.`);
    expect(out.text.slice(out.range.start, out.range.end)).toBe("Start");
  });

  it("guards a close marker that stays at the start of a line", () => {
    const doc = "Alpha beta.\n\nGamma.";
    const out = addComment(doc, sel(doc, "beta.\n\n"), T);
    expect(out.text).toBe(`Alpha <!--mica:c:${T}-->beta.\n\n&#8288;<!--/mica:c:${T}-->Gamma.`);
    expect(out.text.slice(out.range.start, out.range.end)).toBe("beta.\n\n");
    expect(scan(out.text).segments[0]?.inner).toBe("beta.\n\n");
  });

  it("guards only the open marker of a point comment at a line's start", () => {
    const doc = "Alpha.\nGamma.";
    const out = addComment(doc, sel(doc, "Gamma", true), T);
    expect(out.text).toBe(`Alpha.\n&#8288;<!--mica:c:${T}--><!--/mica:c:${T}-->Gamma.`);
    expect(out.range.start).toBe(out.range.end);
    expect(out.text.slice(0, out.range.start)).toBe(`Alpha.\n&#8288;<!--mica:c:${T}-->`);
  });

  it("writes no guard for a marker alone on its line", () => {
    const doc = "One.\n\nTwo.";
    const out = addComment(doc, { start: 5, end: doc.indexOf("Two") + 3 }, T);
    expect(out.text).toBe(`One.\n<!--mica:c:${T}-->\nTwo<!--/mica:c:${T}-->.`);
    const end = addComment(doc, { start: 0, end: 5 }, T);
    expect(end.text).toBe(`&#8288;<!--mica:c:${T}-->One.\n<!--/mica:c:${T}-->\nTwo.`);
  });

  it("writes no guard for a marker that does not begin a line's content", () => {
    const cases: [string, string][] = [
      ["Say one thing.", "one"],
      ["# Heading one", "Heading"],
      ["- [ ] one task", "one"],
      ["| one | two |\n| --- | --- |", "one"],
      ["Line one\n**bold** two", "bold"],
    ];
    for (const [doc, select] of cases) {
      const out = addComment(doc, sel(doc, select), T);
      expect(out.text).not.toContain("&#8288;");
      expect(strip(out.text)).toBe(doc);
    }
  });

  it("leaves another marker's missing guard alone", () => {
    const doc = `<!--mica:c:${U}-->Start<!--/mica:c:${U}--> here.\nNext line.`;
    const out = addComment(doc, sel(doc, "here"), T);
    expect(out.text.startsWith(`<!--mica:c:${U}-->`)).toBe(true);
    const before = addComment(doc, { start: 0, end: 0 }, T);
    expect(before.text.startsWith(`&#8288;<!--mica:c:${T}--><!--/mica:c:${T}--><!--mica:c:${U}-->`)).toBe(true);
  });

  it("keeps markers off a backslash that would escape them", () => {
    const doc = "price \\*not emphasis\\* here";
    const at = doc.indexOf("*not");
    const out = addComment(doc, { start: at, end: at + 3 }, T);
    expect(strip(out.text)).toBe(doc);
    expect(out.text).toContain(`<!--mica:c:${T}-->\\*no`);
  });

  it("refuses an end inside a fenced code block", () => {
    const doc = "Intro.\n\n```sh\nbake --all\n```\n\nOutro.";
    expect(refusal(() => addComment(doc, sel(doc, "bake"), T))).toBe("inside_code_block");
    expect(refusal(() => addComment(doc, sel(doc, "Intro.\n\n```sh\nbake"), T))).toBe("inside_code_block");
    expect(refusal(() => addComment(doc, sel(doc, "sh\n"), T))).toBe("inside_code_block");
  });

  it("wraps a whole fence from the text around it", () => {
    const doc = "Intro.\n\n```sh\nbake --all\n```\n\nOutro.";
    const out = addComment(doc, sel(doc, "Intro.\n\n```sh\nbake --all\n```\n\nOutro"), T);
    expect(strip(out.text)).toBe(doc);
    expect(out.text.startsWith(`&#8288;<!--mica:c:${T}-->Intro.`)).toBe(true);
  });

  it("refuses when a marker would open a table row without a leading pipe", () => {
    const doc = "Plan | Price\n--- | ---\nBasic | 4";
    expect(refusal(() => addComment(doc, sel(doc, "Basic"), T))).toBe("table_structure");
    expect(addComment(doc, sel(doc, "4"), T).text).toBe(`Plan | Price\n--- | ---\nBasic | <!--mica:c:${T}-->4<!--/mica:c:${T}-->`);
  });

  it("places a comment inside one cell", () => {
    const out = addComment(TABLE, sel(TABLE, "Basic | 4"), T);
    expect(out.text).toContain(`| <!--mica:c:${T}-->Basic<!--/mica:c:${T}--> | 4 |`);
    expect(strip(out.text)).toBe(TABLE);
  });

  it("refuses a bad range, a bad token and a token already in use", () => {
    expect(refusal(() => addComment("abc", { start: 2, end: 1 }, T))).toBe("out_of_bounds");
    expect(refusal(() => addComment("abc", { start: 0, end: 4 }, T))).toBe("out_of_bounds");
    expect(refusal(() => addComment("abc", { start: -1, end: 1 }, T))).toBe("out_of_bounds");
    expect(refusal(() => addComment("abc", { start: 0.5, end: 1 }, T))).toBe("out_of_bounds");
    expect(refusal(() => addComment("abc", { start: 0, end: 1 }, "bad"))).toBe("error:invalid_token");
    const used = `a<!--mica:c:${T}-->b<!--/mica:c:${T}-->`;
    expect(refusal(() => addComment(used, { start: 0, end: 1 }, T))).toBe("error:token_in_use");
  });
});

describe("addSuggestion", () => {
  const doc = "Bake the rolls at low heat.\r\nServe warm.\r\n";

  it("writes a replacement that accepts and rejects cleanly", () => {
    const out = addSuggestion(doc, sel(doc, "low"), "high", T);
    expect(out.text).toBe(
      `Bake the rolls at <!--mica:s-:${T}-->low<!--/mica:s:${T}--><!--mica:s+:${T}-->high<!--/mica:s:${T}--> heat.\r\nServe warm.\r\n`,
    );
    expect(out.text.slice(out.range.start, out.range.end)).toBe("high");
    expect(shape(out.text, T)).toEqual({ kind: "replace", deleted: "low", inserted: "high" });
    expect(accept(out.text, T)).toBe(doc.replace("low", "high"));
    expect(reject(out.text, T)).toBe(doc);
  });

  it("writes an insertion", () => {
    const at = doc.indexOf("warm");
    const out = addSuggestion(doc, { start: at, end: at }, "very ", T);
    expect(shape(out.text, T)).toEqual({ kind: "insert", deleted: "", inserted: "very " });
    expect(out.text.slice(out.range.start, out.range.end)).toBe("very ");
    expect(accept(out.text, T)).toBe(doc.replace("warm", "very warm"));
    expect(reject(out.text, T)).toBe(doc);
  });

  it("writes a deletion", () => {
    const out = addSuggestion(doc, sel(doc, " at low heat"), "", T);
    expect(shape(out.text, T)).toEqual({ kind: "delete", deleted: " at low heat", inserted: "" });
    expect(out.text.slice(out.range.start, out.range.end)).toBe(" at low heat");
    expect(accept(out.text, T)).toBe(doc.replace(" at low heat", ""));
    expect(reject(out.text, T)).toBe(doc);
  });

  it("replaces a whole token when the edit cuts it", () => {
    const d = "Read [the old plan](plan.md) today.";
    const out = addSuggestion(d, sel(d, "old"), "new", T);
    expect(shape(out.text, T)).toEqual({ kind: "replace", deleted: "[the old plan](plan.md)", inserted: "[the new plan](plan.md)" });
    expect(accept(out.text, T)).toBe("Read [the new plan](plan.md) today.");
    expect(reject(out.text, T)).toBe(d);
  });

  it("turns an insertion inside a token into a replacement of the token", () => {
    const d = "Run `make all` now.";
    const at = d.indexOf(" all");
    const out = addSuggestion(d, { start: at, end: at }, " clean", T);
    expect(shape(out.text, T)).toEqual({ kind: "replace", deleted: "`make all`", inserted: "`make clean all`" });
  });

  it("inserts before a token when the point is at its first character", () => {
    const d = "Back to [Map](map.md).";
    const at = d.indexOf("[");
    const out = addSuggestion(d, { start: at, end: at }, "the ", T);
    expect(shape(out.text, T)).toEqual({ kind: "insert", deleted: "", inserted: "the " });
  });

  it("does not copy markers inside a widened token into the new text", () => {
    const d = `See [the <!--mica:c:${U}-->old<!--/mica:c:${U}--> plan](plan.md).`;
    const out = addSuggestion(d, sel(d, "plan.md"), "next.md", T);
    expect(shape(out.text, T)?.inserted).toBe("[the old plan](next.md)");
    expect(scan(out.text).segments.filter((s) => s.token === U)).toHaveLength(1);
  });

  it("can sit inside a comment, and a comment can sit inside it", () => {
    const withComment = `a <!--mica:c:${U}-->b c d<!--/mica:c:${U}--> e`;
    const at = withComment.indexOf("b c d") + 2;
    const out = addSuggestion(withComment, { start: at, end: at + 1 }, "C", T);
    expect(accept(out.text, T)).toBe(withComment.replace("b c d", "b C d"));
    const around = addSuggestion(withComment, sel(withComment, "a "), "A ", T);
    expect(reject(around.text, T)).toBe(withComment);
  });

  it("handles non-ASCII text", () => {
    const d = "Grüße an alle 🌍.";
    const out = addSuggestion(d, sel(d, "alle"), "euch", T);
    expect(accept(out.text, T)).toBe("Grüße an euch 🌍.");
  });

  describe("refuses nested suggestions", () => {
    const pending = `one <!--mica:s-:${U}-->two<!--/mica:s:${U}--><!--mica:s+:${U}-->deux<!--/mica:s:${U}--> three`;

    it("inside a pending suggestion's text", () => {
      expect(refusal(() => addSuggestion(pending, sel(pending, "deux"), "zwei", T))).toBe("inside_suggestion");
      expect(refusal(() => addSuggestion(pending, sel(pending, "two"), "", T))).toBe("inside_suggestion");
    });

    it("overlapping or wrapping one", () => {
      const into = { start: 0, end: pending.indexOf("two") + 2 };
      expect(refusal(() => addSuggestion(pending, into, "uno", T))).toBe("inside_suggestion");
      expect(refusal(() => addSuggestion(pending, { start: 0, end: pending.length }, "all", T))).toBe("inside_suggestion");
    });

    it("between the halves of a replacement", () => {
      const at = pending.indexOf(`<!--mica:s+:`);
      expect(refusal(() => addSuggestion(pending, { start: at, end: at }, "x", T))).toBe("inside_suggestion");
    });

    it("but allows one right beside it", () => {
      const at = pending.indexOf(" three");
      const out = addSuggestion(pending, { start: at, end: at }, ",", T);
      expect(accept(out.text, T)).toBe(pending.replace(" three", ", three"));
    });
  });

  it("refuses an empty edit and an edit that changes nothing", () => {
    expect(refusal(() => addSuggestion(doc, { start: 3, end: 3 }, "", T))).toBe("empty_range");
    expect(refusal(() => addSuggestion(doc, sel(doc, "low"), "low", T))).toBe("empty_range");
  });

  it("refuses an edit in or on a fenced code block", () => {
    const d = "Intro.\n\n```sh\nbake --all\n```\n\nOutro.";
    expect(refusal(() => addSuggestion(d, sel(d, "bake"), "cook", T))).toBe("inside_code_block");
    expect(refusal(() => addSuggestion(d, sel(d, "```sh"), "~~~sh", T))).toBe("inside_code_block");
    const out = addSuggestion(d, sel(d, "Intro.\n\n```sh\nbake --all\n```\n\nOutro"), "Gone", T);
    expect(accept(out.text, T)).toBe("Gone.");
  });

  it("refuses an edit across or breaking a table", () => {
    expect(refusal(() => addSuggestion(TABLE, sel(TABLE, "Basic | 4"), "x", T))).toBe("table_structure");
    expect(refusal(() => addSuggestion(TABLE, sel(TABLE, "bakery.\n\n| Plan"), "x", T))).toBe("table_structure");
    expect(refusal(() => addSuggestion(TABLE, sel(TABLE, "|:---|"), "|---|", T))).toBe("table_structure");
    expect(refusal(() => addSuggestion(TABLE, sel(TABLE, "Basic"), "a | b", T))).toBe("table_structure");
    expect(refusal(() => addSuggestion(TABLE, sel(TABLE, "Basic"), "a\nb", T))).toBe("table_structure");
    const ok = addSuggestion(TABLE, sel(TABLE, "Basic"), "Starter \\| lite", T);
    expect(accept(ok.text, T)).toBe(TABLE.replace("Basic", "Starter \\| lite"));
  });

  it("refuses a replacement that holds a marker, a bad range and a token in use", () => {
    expect(refusal(() => addSuggestion(doc, sel(doc, "low"), `<!--mica:c:${U}-->`, T))).toBe("error:marker_in_text");
    expect(refusal(() => addSuggestion(doc, { start: 5, end: 500 }, "x", T))).toBe("out_of_bounds");
    const used = `a<!--mica:c:${T}-->b<!--/mica:c:${T}-->`;
    expect(refusal(() => addSuggestion(used, { start: 0, end: 1 }, "x", T))).toBe("error:token_in_use");
  });
});

describe("addSuggestion: guards (spec 5, rule 7)", () => {
  const G = "&#8288;";
  const pair = (kind: "s+" | "s-", inner: string): string => `<!--mica:${kind}:${T}-->${inner}<!--/mica:s:${T}-->`;

  it("guards each shape that begins a line, and decides back to the original", () => {
    const doc = "Line one\nline two";
    const rep = addSuggestion(doc, sel(doc, "line"), "Line", T);
    expect(rep.text).toBe(`Line one\n${G}${pair("s-", "line")}${pair("s+", "Line")} two`);
    expect(rep.text.slice(rep.range.start, rep.range.end)).toBe("Line");
    expect(accept(rep.text, T)).toBe("Line one\nLine two");
    expect(reject(rep.text, T)).toBe(doc);
    const ins = addSuggestion(doc, sel(doc, "line", true), "new ", T);
    expect(ins.text).toBe(`Line one\n${G}${pair("s+", "new ")}line two`);
    expect(ins.text.slice(ins.range.start, ins.range.end)).toBe("new ");
    expect(reject(ins.text, T)).toBe(doc);
    const del = addSuggestion(doc, sel(doc, "line "), "", T);
    expect(del.text).toBe(`Line one\n${G}${pair("s-", "line ")}two`);
    expect(del.text.slice(del.range.start, del.range.end)).toBe("line ");
    expect(accept(del.text, T)).toBe("Line one\ntwo");
  });

  it("guards a suggestion at the start of a document, a list item and a quote", () => {
    const start = "Draft figures.";
    expect(addSuggestion(start, sel(start, "Draft"), "Final", T).text).toBe(`${G}${pair("s-", "Draft")}${pair("s+", "Final")} figures.`);
    const list = "- one\n- two";
    expect(addSuggestion(list, sel(list, "two", true), "and ", T).text).toBe(`- one\n- ${G}${pair("s+", "and ")}two`);
    const quote = "> one\n> two";
    expect(addSuggestion(quote, sel(quote, "two"), "", T).text).toBe(`> one\n> ${G}${pair("s-", "two")}`);
  });

  it("guards the close of a deletion that ends at a line's start", () => {
    const doc = "One.\nTwo.";
    const out = addSuggestion(doc, sel(doc, ".\n"), "", T);
    expect(out.text).toBe(`One${pair("s-", ".\n").replace(`<!--/mica`, `${G}<!--/mica`)}Two.`);
    expect(accept(out.text, T)).toBe("OneTwo.");
    expect(reject(out.text, T)).toBe(doc);
  });

  it("writes no guard for a marker alone on its line or in the middle of one", () => {
    const doc = "One.\n\nTwo.";
    expect(addSuggestion(doc, { start: 5, end: 5 }, "\nNew.\n", T).text).toBe(`One.\n${pair("s+", "\nNew.\n")}\nTwo.`);
    const mid = "Bake at low heat.";
    expect(addSuggestion(mid, sel(mid, "low"), "high", T).text).not.toContain(G);
  });
});

describe("unguardedMarkers and addMissingGuards", () => {
  const G = "&#8288;";
  const c = (tok: string, inner: string): string => `<!--mica:c:${tok}-->${inner}<!--/mica:c:${tok}-->`;

  it("finds a marker that begins a line's content with text after it", () => {
    const doc = `${c(T, "One")} two.\n- ${c(U, "Three")}\n> four`;
    expect(unguardedMarkers(doc)).toEqual([0, doc.indexOf(`<!--mica:c:${U}`)]);
    const fixed = addMissingGuards(doc);
    expect(fixed.added).toBe(2);
    expect(fixed.text).toBe(`${G}${c(T, "One")} two.\n- ${G}${c(U, "Three")}\n> four`);
    expect(unguardedMarkers(fixed.text)).toEqual([]);
    expect(strip(fixed.text)).toBe(strip(doc));
  });

  it("counts either form of guard, and leaves guarded markers alone", () => {
    for (const g of [G, "\u2060"]) {
      const doc = `${g}${c(T, "One")} two.`;
      expect(unguardedMarkers(doc)).toEqual([]);
      expect(addMissingGuards(doc)).toEqual({ text: doc, added: 0 });
    }
  });

  it("skips markers alone on a line, inside a line, in code and in display math", () => {
    const docs = [
      `One.\n<!--mica:c:${T}-->\nTwo<!--/mica:c:${T}-->.`,
      `Say ${c(T, "one")} thing.`,
      `# ${c(T, "Title")}`,
      "```\n" + c(T, "code") + "\n```",
      `$$\n${c(T, "x^2")}\n$$`,
      `Text <!--/mica:c:${T}--> here\n<!--/mica:c:${T}-->more`,
    ];
    for (const doc of docs) expect(unguardedMarkers(doc)).toEqual([]);
  });

  it("finds a close marker and an orphan that begin a line", () => {
    const doc = `<!--mica:c:${T}-->One.\n<!--/mica:c:${T}-->Two.\n<!--mica:c:${U}-->Three.`;
    expect(unguardedMarkers(doc)).toEqual([0, doc.indexOf(`<!--/mica`), doc.indexOf(`<!--mica:c:${U}`)]);
  });

  it("guards only the first of several markers that open a line", () => {
    const doc = `<!--mica:c:${T}--><!--/mica:c:${T}-->Text.`;
    expect(unguardedMarkers(doc)).toEqual([0]);
  });

  it("keeps CRLF line endings", () => {
    const doc = `One.\r\n${c(T, "Two")}\r\n`;
    expect(addMissingGuards(doc).text).toBe(`One.\r\n${G}${c(T, "Two")}\r\n`);
  });
});

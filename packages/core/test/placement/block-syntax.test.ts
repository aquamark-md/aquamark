// SPDX-License-Identifier: MIT
/** Placement around a line's opening syntax (spec 5, rule 11). */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { accept, reject, strip } from "../../src/markers/index.js";
import { PlacementError, addComment, addMissingGuards, addSuggestion, anchorRange, unguardedMarkers } from "../../src/placement/index.js";
import { analyse, lineSyntax, mathRegions, openingSyntax } from "../../src/placement/structure.js";
import type { Range } from "../../src/types.js";

const T = "B1ockTok3n";
const G = "&#8288;";
const O = `<!--mica:c:${T}-->`;
const C = `<!--/mica:c:${T}-->`;
const D = `<!--mica:s-:${T}-->`;
const I = `<!--mica:s+:${T}-->`;
const E = `<!--/mica:s:${T}-->`;

function sel(doc: string, select: string, point = false): Range {
  const start = doc.indexOf(select);
  if (start < 0) throw new Error("fixture selection not found");
  return { start, end: point ? start : start + select.length };
}
const comment = (doc: string, select: string, point = false): string => addComment(doc, sel(doc, select, point), T).text;
const suggest = (doc: string, select: string, w: string, point = false): string => addSuggestion(doc, sel(doc, select, point), w, T).text;
const anchored = (doc: string, select: string): string => {
  const r = anchorRange(doc, sel(doc, select));
  return doc.slice(r.start, r.end);
};

describe("openingSyntax", () => {
  it("reads indentation, quote and list markers, a task box and a heading's hashes", () => {
    expect(openingSyntax("Plain text").length).toBe(0);
    expect(openingSyntax("   Indented").length).toBe(3);
    expect(openingSyntax("> > Quoted").length).toBe(4);
    expect(openingSyntax(">Tight").length).toBe(1);
    expect(openingSyntax("- Item").length).toBe(2);
    expect(openingSyntax("12) Item").length).toBe(4);
    expect(openingSyntax("> - [x] Done").length).toBe(8);
    expect(openingSyntax("## Venue")).toEqual({ length: 3, heading: true, thematic: false });
    expect(openingSyntax("- # Title")).toEqual({ length: 4, heading: true, thematic: false });
  });

  it("takes a task box only right after a list marker and with text after it", () => {
    expect(openingSyntax("[ ] not a task").length).toBe(0);
    expect(openingSyntax("- [ ]").length).toBe(2);
    expect(openingSyntax("- [y] no").length).toBe(2);
  });

  it("does not take hashtags, emphasis or seven hashes for syntax", () => {
    expect(openingSyntax("#hashtag").length).toBe(0);
    expect(openingSyntax("**bold** start").length).toBe(0);
    expect(openingSyntax("####### seven").length).toBe(0);
    expect(openingSyntax("-1 degrees").length).toBe(0);
  });

  it("knows a thematic break, even one spelled like list markers", () => {
    expect(openingSyntax("***").thematic).toBe(true);
    expect(openingSyntax("- - -").thematic).toBe(true);
    expect(openingSyntax("> ___").thematic).toBe(true);
    expect(openingSyntax("- ***").thematic).toBe(true);
    expect(openingSyntax("-*-").thematic).toBe(false);
  });
});

describe("lineSyntax", () => {
  const lines = (doc: string) => {
    const s = analyse(doc);
    return lineSyntax(s, mathRegions(s));
  };

  it("finds a heading's closing sequence and leaves trailing white space out of content", () => {
    const [h, p] = lines("## Venue ##\nText   \n");
    expect(h).toMatchObject({ contentStart: 3, contentEnd: 8, closingAt: 8 });
    expect(p).toMatchObject({ contentStart: 12, contentEnd: 16 });
    expect(lines("# Title#\n")[0]?.closingAt).toBeUndefined();
    expect(lines("# #\n")[0]).toMatchObject({ contentStart: 2, contentEnd: 2, closingAt: 2 });
  });

  it("marks setext underlines only under paragraph text, and fence lines and thematic breaks as whole", () => {
    const doc = "Title\n=====\n\n=== text\n\n# H\n---\n\n```\ncode\n```\n";
    const ls = lines(doc);
    expect(ls.map((l) => l.whole)).toEqual([false, true, false, false, false, false, true, false, true, false, true, false]);
    expect(ls[9]?.other).toBe(true);
  });

  it("leaves front matter, table rows and display math to their own rules", () => {
    const doc = "---\na: 1\n---\n| a |\n|---|\n| 1 |\n\n$$\nx\n$$\n";
    expect(lines(doc).map((l) => l.other)).toEqual([true, true, true, true, true, true, false, true, true, true, false]);
  });
});

describe("rule 11 for comments", () => {
  it("starts a range after a heading's hashes, with no guard", () => {
    expect(comment("# Launch week\n", "# Launch")).toBe(`# ${O}Launch${C} week\n`);
    expect(comment("> ## Venue\n", "> ## Venue")).toBe(`> ## ${O}Venue${C}\n`);
    expect(comment("- # Title\n", "- # Title")).toBe(`- # ${O}Title${C}\n`);
  });

  it("starts a range after quote and list markers, with a guard", () => {
    expect(comment("> Late orders\n", "> Late")).toBe(`> ${G}${O}Late${C} orders\n`);
    expect(comment("> > Late orders\n", "> > Late")).toBe(`> > ${G}${O}Late${C} orders\n`);
    expect(comment("- Bread\n- Rolls\n", "- Rolls")).toBe(`- Bread\n- ${G}${O}Rolls${C}\n`);
    expect(comment("1. Mix\n2) Bake\n", "2) Bake")).toBe(`1. Mix\n2) ${G}${O}Bake${C}\n`);
    expect(comment("- Bread\n  - Rolls\n", "  - Rolls")).toBe(`- Bread\n  - ${G}${O}Rolls${C}\n`);
    expect(comment("- Bread\n  with seeds\n", "  with")).toBe(`- Bread\n  ${G}${O}with${C} seeds\n`);
  });

  it("starts a range after a task box, with no guard", () => {
    expect(comment("- [ ] Order flour\n", "- [ ] Order")).toBe(`- [ ] ${O}Order${C} flour\n`);
    expect(comment("> - [X] Done\n", "> - [X] Done")).toBe(`> - [X] ${O}Done${C}\n`);
  });

  it("moves a start in the middle of the syntax too", () => {
    expect(comment("## Venue\n", "# Venue")).toBe(`## ${O}Venue${C}\n`);
    expect(comment("> > Late\n", " > Late")).toBe(`> > ${G}${O}Late${C}\n`);
  });

  it("moves a start on a line with only syntax to the next line with content", () => {
    expect(comment("> One.\n>\n> Two.\n", ">\n> Two")).toBe(`> One.\n>\n> ${G}${O}Two${C}.\n`);
    expect(comment("- \n\nText here.\n", "- \n\nText")).toBe(`- \n\n${G}${O}Text${C} here.\n`);
  });

  it("ends a range that ends on syntax at the end of the content before, skipping blank lines", () => {
    expect(comment("Orders close at noon.\n\n- Bread\n", "noon.\n\n")).toBe(`Orders close at ${O}noon.${C}\n\n- Bread\n`);
    expect(comment("Orders close at noon.\n\n- Bread\n", "noon.\n\n-")).toBe(`Orders close at ${O}noon.${C}\n\n- Bread\n`);
    expect(comment("> One.\n>\n> > Two.\n", "One.\n>\n> >")).toBe(`> ${G}${O}One.${C}\n>\n> > Two.\n`);
  });

  it("keeps an end right after the syntax there, with a guard, as for any line start", () => {
    expect(comment("Bread.\n- Rolls\n", "Bread.\n- ")).toBe(`${G}${O}Bread.\n- ${G}${C}Rolls\n`);
  });

  it("keeps a hard break when an end moves back to the line before", () => {
    expect(comment("Line one  \n  two\n", "one  \n ")).toBe(`Line ${O}one${C}  \n  two\n`);
    expect(comment("Line one\\\n  two\n", "one\\\n ")).toBe(`Line ${O}one${C}\\\n  two\n`);
  });

  it("moves a point on syntax to the start of the content", () => {
    expect(comment("- Rolls\n", "- Rolls", true)).toBe(`- ${G}${O}${C}Rolls\n`);
    expect(comment("## Venue\n", "## Venue", true)).toBe(`## ${O}${C}Venue\n`);
    expect(comment("- [ ] Flour\n", "[ ]", true)).toBe(`- [ ] ${O}${C}Flour\n`);
  });

  it("turns a range of nothing but syntax into a point", () => {
    expect(comment("- Bread\n", "- ")).toBe(`- ${G}${O}${C}Bread\n`);
    expect(comment("Text.\n# Title\n", "#")).toBe(`Text.\n# ${O}${C}Title\n`);
  });

  it("keeps markers out of a heading's closing sequence", () => {
    expect(comment("## Venue ##\n", "Venue ##")).toBe(`## ${O}Venue${C} ##\n`);
    expect(comment("## Venue ##\n", "Venue #")).toBe(`## ${O}Venue${C} ##\n`);
    expect(comment("## Venue ##\nNext line.\n", "##\nNext")).toBe(`## Venue ##\n${G}${O}Next${C} line.\n`);
    expect(addComment("## Venue ##\n", { start: 10, end: 10 }, T).text).toBe(`## Venue${O}${C} ##\n`);
  });

  it("keeps markers off setext underlines, thematic breaks and fence lines", () => {
    expect(comment("Launch week\n===\n", "week\n==")).toBe(`Launch ${O}week${C}\n===\n`);
    expect(comment("Title\n=====\nNext para\n", "=====\nNext")).toBe(`Title\n=====\n${G}${O}Next${C} para\n`);
    expect(comment("Intro.\n\n***\n\nMore.\n", "Intro.\n\n***")).toBe(`${G}${O}Intro.${C}\n\n***\n\nMore.\n`);
    expect(comment("Intro.\n\n***\n\nMore.\n", "***\n\nMore")).toBe(`Intro.\n\n***\n\n${G}${O}More${C}.\n`);
    expect(comment("Intro.\n\n- - -\n", "- - -", true)).toBe(`Intro.${O}${C}\n\n- - -\n`);
    expect(comment("Run it.\n\n```sh\nbake\n```\n", "it.\n\n```")).toBe(`Run ${O}it.${C}\n\n\`\`\`sh\nbake\n\`\`\`\n`);
    expect(comment("```sh\nbake\n```\n\nDone.\n", "```\n\nDone")).toBe(`\`\`\`sh\nbake\n\`\`\`\n\n${G}${O}Done${C}.\n`);
  });

  it("leaves text that only looks like an underline alone", () => {
    expect(comment("Para\n\n=== not\n", "=== not")).toBe(`Para\n\n${G}${O}=== not${C}\n`);
  });

  it("refuses when a move brings a marker into a fenced block's content", () => {
    const doc = "Para.\n\n```sh\ncode\n```\n- item\n";
    expect(() => addComment(doc, sel(doc, "Para.\n\n```sh\ncode\n```\n-"), T)).toThrow(PlacementError);
    expect(() => addComment(doc, sel(doc, "```sh\ncode\n```\n- item"), T)).toThrow(PlacementError);
  });

  it("leaves table rows to rule 1 and display math to rule 4", () => {
    expect(anchored("> | a | b |\n> |---|---|\n> | 1 | 2 |\n", "> | 1")).toBe("1");
    expect(anchored("> $$\n> E = mc^2\n> $$\n", "> $$\n> E")).toBe("\n> E = mc^2");
  });

  it("works with CRLF line endings", () => {
    expect(comment("# Title\r\n\r\n- one\r\n", "# Title\r\n\r\n-")).toBe(`# ${O}Title${C}\r\n\r\n- one\r\n`);
    expect(comment("- one\r\n- two\r\n", "- two")).toBe(`- one\r\n- ${G}${O}two${C}\r\n`);
  });

  it("stays byte-clean", () => {
    const doc = "# Launch week ##\n\n> - [ ] Order flour\n> - Book the hall\n\n***\n";
    for (const select of ["# Launch", "> - [ ] Order flour\n> - Book", "week ##\n\n> -", "***"]) {
      expect(strip(comment(doc, select))).toBe(doc);
    }
  });
});

describe("rule 11 for suggestions", () => {
  it("keeps opening syntax the old and new text share outside the markers", () => {
    expect(suggest("# Launch week\n", "# Launch week", "# Launch day")).toBe(`# ${D}Launch week${E}${I}Launch day${E}\n`);
    expect(suggest("> - Rolls\n", "> - Rolls", "> - Buns")).toBe(`> - ${G}${D}Rolls${E}${I}Buns${E}\n`);
    expect(suggest("- [ ] Flour\n", "- [ ] Flour", "- [ ] Rye flour")).toBe(`- [ ] ${D}Flour${E}${I}Rye flour${E}\n`);
    expect(suggest("- Bread\n- Rolls\n", "- Rolls", "- ")).toBe(`- Bread\n- ${G}${D}Rolls${E}\n`);
  });

  it("does the same at the end, for the next line's syntax and a closing sequence", () => {
    expect(suggest("- Bread\n- Rolls\n", "- Bread\n", "- Buns\n")).toBe(`- ${G}${D}Bread${E}${I}Buns${E}\n- Rolls\n`);
    expect(suggest("- Bread\n- Rolls\n", "Bread\n- ", "Buns\n- ")).toBe(`- ${G}${D}Bread${E}${I}Buns${E}\n- Rolls\n`);
    expect(suggest("## Venue ##\n", "Venue ##", "Hall ##")).toBe(`## ${D}Venue${E}${I}Hall${E} ##\n`);
  });

  it("decides back to the original or to the edit", () => {
    const doc = "# Launch week\n\n- Bread\n- Rolls\n";
    const out = suggest(doc, "# Launch week", "# Launch day");
    expect(reject(out, T)).toBe(doc);
    expect(accept(out, T)).toBe("# Launch day\n\n- Bread\n- Rolls\n");
    const multi = suggest(doc, "- Bread\n", "- Buns\n");
    expect(accept(multi, T)).toBe("# Launch week\n\n- Buns\n- Rolls\n");
  });

  it("writes an edit that changes, adds or removes syntax as given", () => {
    expect(suggest("# Launch week\n", "# Launch week", "## Launch week")).toBe(`${G}${D}# Launch week${E}${I}## Launch week${E}\n`);
    expect(suggest("- Rolls\n", "- Rolls", "* Rolls")).toBe(`${G}${D}- Rolls${E}${I}* Rolls${E}\n`);
    expect(suggest("- Bread\n- Rolls\n", "- Rolls", "Fresh ", true)).toBe(`- Bread\n${G}${I}Fresh ${E}- Rolls\n`);
  });

  it("refuses an edit that changes nothing once the shared syntax is left out", () => {
    const doc = "# Launch week\n";
    expect(() => addSuggestion(doc, sel(doc, "# "), "# ", T)).toThrow(PlacementError);
  });
});

describe("rule 7 after opening syntax", () => {
  it("finds no missing guard after a heading's hashes or a task box, and one after a quote marker", () => {
    const doc = `# ${O}Launch${C}\n\n- [ ] ${O.replace(T, "B2ockTok3n")}Flour${C.replace(T, "B2ockTok3n")}\n\n> ${I}Late ${E}orders\n`;
    expect(unguardedMarkers(doc)).toEqual([doc.indexOf(I)]);
  });
});

describe("the new cases' outputs need no repair", () => {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../conformance/cases/placement");
  const outputs = fs
    .readdirSync(dir)
    .filter((name) => name.startsWith("block-syntax-"))
    .map((name) => ({
      name,
      input: JSON.parse(fs.readFileSync(path.join(dir, name, "input.json"), "utf8")) as { op: string },
      expected: JSON.parse(fs.readFileSync(path.join(dir, name, "expected.json"), "utf8")) as { text?: string },
    }))
    .filter((c) => c.input.op.startsWith("write-") && typeof c.expected.text === "string");

  it("has cases to check", () => {
    expect(outputs.length).toBeGreaterThan(20);
  });
  for (const c of outputs) {
    it(c.name, () => {
      const text = c.expected.text as string;
      expect(addMissingGuards(text)).toEqual({ text, added: 0 });
    });
  }
});

// SPDX-License-Identifier: MIT
/** Tags over several lines in block quotes, and unclosed tags (spec 5, rule 10). */
import { describe, expect, it } from "vitest";
import { accept, reject, strip } from "../../src/markers/index.js";
import {
  addComment,
  addMissingGuards,
  addSuggestion,
  anchorRange,
  suggestionRange,
  unguardedMarkers,
} from "../../src/placement/index.js";
import { analyse, documentTokens, tagLength } from "../../src/placement/structure.js";
import { AquaMarkError, type Range } from "../../src/types.js";

const T = "Qu0tedTok3n";
const G = "&#8288;";
const C = `<!--mica:c:${T}-->`;
const CC = `<!--/mica:c:${T}-->`;

function sel(doc: string, select: string, point = false): Range {
  const start = doc.indexOf(select);
  if (start < 0) throw new Error("fixture selection not found");
  return { start, end: point ? start : start + select.length };
}

function refusal(f: () => unknown): string | null {
  try {
    f();
    return null;
  } catch (err) {
    return err instanceof AquaMarkError ? err.code : "other";
  }
}

/** The tags and unclosed tags of a document, as their text. */
function tags(doc: string): string[] {
  return documentTokens(analyse(doc), true)
    .filter((t) => t.kind === "tag" || t.kind === "unclosed")
    .map((t) => `${t.kind}:${doc.slice(t.start, t.end)}`);
}

const QUOTED = '> <Callout type="tip"\n> title="Note">\n> Read this first.\n> </Callout>\n';

describe("tags over several lines in a block quote", () => {
  it("reads each continuation line after its quote markers, so a quote marker never closes the tag", () => {
    expect(tags(QUOTED)).toEqual(['tag:<Callout type="tip"\n> title="Note">', "tag:</Callout>"]);
    expect(tags('> <Callout\n>   type="tip"\n>   title="Note">\n')).toEqual(['tag:<Callout\n>   type="tip"\n>   title="Note">']);
  });

  it("reads nested quotes, with or without spaces between the markers, and lazy lines", () => {
    expect(tags('> > <Callout type="tip"\n> > title="Note">\n')).toEqual(['tag:<Callout type="tip"\n> > title="Note">']);
    expect(tags('>> <Callout type="tip"\n>>title="Note">\n')).toEqual(['tag:<Callout type="tip"\n>>title="Note">']);
    expect(tags('> <Callout type="tip"\ntitle="Note">\n')).toEqual(['tag:<Callout type="tip"\ntitle="Note">']);
    expect(tags('> > <Callout type="tip"\n> title="Note">\n')).toEqual(['tag:<Callout type="tip"\n> title="Note">']);
  });

  it("reads an attribute value that runs over a quote's lines, and CRLF line endings", () => {
    expect(tags('> <Callout title="Read\n> this">\n')).toEqual(['tag:<Callout title="Read\n> this">']);
    expect(tags('> <Callout type="tip"\r\n> title="Note">\r\n')).toEqual(['tag:<Callout type="tip"\r\n> title="Note">']);
  });

  it("grows a comment over the whole tag from either line, and moves a point before it", () => {
    const whole = `> ${G}${C}<Callout type="tip"\n> title="Note">${CC}\n> Read this first.\n> </Callout>\n`;
    expect(addComment(QUOTED, sel(QUOTED, "Note"), T).text).toBe(whole);
    expect(addComment(QUOTED, sel(QUOTED, "tip"), T).text).toBe(whole);
    expect(anchorRange(QUOTED, sel(QUOTED, "title", true))).toEqual({ start: 2, end: 2 });
  });

  it("takes the whole tag in a suggestion, and accept and reject give whole tags back", () => {
    const r = suggestionRange(QUOTED, sel(QUOTED, "Note"));
    expect(QUOTED.slice(r.start, r.end)).toBe('<Callout type="tip"\n> title="Note">');
    const placed = addSuggestion(QUOTED, sel(QUOTED, "Note"), "Tip", T);
    expect(accept(placed.text, T)).toBe(QUOTED.replace("Note", "Tip"));
    expect(reject(placed.text, T)).toBe(QUOTED);
    expect(strip(placed.text)).toBe(QUOTED.replace("Note", "Note\"><Callout type=\"tip\"\n> title=\"Tip"));
  });

  it("writes only guards that repair would write", () => {
    for (const text of [
      addComment(QUOTED, sel(QUOTED, "Note"), T).text,
      addSuggestion(QUOTED, sel(QUOTED, "tip"), "warning", T).text,
      addComment(QUOTED, sel(QUOTED, "Read"), T).text,
    ]) {
      expect(unguardedMarkers(text)).toEqual([]);
      expect(addMissingGuards(text).added).toBe(0);
    }
  });

  it("does not run onto a line that opens a nested quote, so the tag there is unclosed", () => {
    const doc = '> <Callout type="tip"\n> > title="Note">\n';
    expect(tags(doc)).toEqual(['unclosed:<Callout type="tip"']);
    expect(refusal(() => addComment(doc, sel(doc, "tip"), T))).toBe("inside_tag");
  });

  it("keeps the base syntax's reading of a single-line tag", () => {
    expect(tagLength('<Callout type="tip" title="Note">x')).toBe('<Callout type="tip" title="Note">'.length);
    expect(tagLength('<Callout\n  type="tip">')).toBe(22);
    for (const s of ["<a b=>", "<a\n\nb>", "</a b>", '<a b="x"c>', "<a/ >"]) expect(tagLength(s)).toBe(0);
    expect(tagLength('<Callout type="tip"')).toBe(0);
  });
});

describe("unclosed tags", () => {
  const OPEN = '> <Callout type="tip"\n> title="Note\n>\n> Read this first.\n';

  it("are found up to the end of their block, in a quote and outside one", () => {
    expect(tags(OPEN)).toEqual(['unclosed:<Callout type="tip"\n> title="Note']);
    expect(tags('<Callout type="tip"\n  title="Note\n\nRead.\n')).toEqual(['unclosed:<Callout type="tip"\n  title="Note']);
    expect(tags("Read <Badge\n")).toEqual(["unclosed:<Badge"]);
    expect(tags("Read </Callout\n")).toEqual(["unclosed:</Callout"]);
  });

  it("refuse an end, or a point, from just after the < to the end of the block", () => {
    expect(refusal(() => addComment(OPEN, sel(OPEN, "Note"), T))).toBe("inside_tag");
    expect(refusal(() => addComment(OPEN, sel(OPEN, "type", true), T))).toBe("inside_tag");
    expect(refusal(() => addComment(OPEN, sel(OPEN, "<Callout"), T))).toBe("inside_tag");
    expect(refusal(() => addSuggestion(OPEN, sel(OPEN, "tip"), "warning", T))).toBe("inside_tag");
    // The end of the block is in it too.
    expect(refusal(() => addSuggestion(OPEN, sel(OPEN, "\n>\n>", true), " Later", T))).toBe("inside_tag");
  });

  it("allow a marker just before the <, and a range that holds the whole of it", () => {
    expect(addComment(OPEN, sel(OPEN, "<", true), T).text).toBe(`> ${G}${C}${CC}<Callout type="tip"\n> title="Note\n>\n> Read this first.\n`);
    const all = sel(OPEN, '<Callout type="tip"\n> title="Note\n>\n> Read');
    expect(addComment(OPEN, all, T).text).toBe(`> ${G}${C}<Callout type="tip"\n> title="Note\n>\n> Read${CC} this first.\n`);
    expect(addComment(OPEN, sel(OPEN, "Read this first."), T).text).toBe(`> <Callout type="tip"\n> title="Note\n>\n> ${G}${C}Read this first.${CC}\n`);
  });

  it("leave anchorRange and suggestionRange as they are, without growing over the tag", () => {
    const r = anchorRange(OPEN, sel(OPEN, "Note"));
    expect(OPEN.slice(r.start, r.end)).toBe("Note");
    const s = suggestionRange(OPEN, sel(OPEN, "Note"));
    expect(OPEN.slice(s.start, s.end)).toBe("Note");
  });

  it("are not found where the text stops being a tag's beginning, or inside a link's label", () => {
    expect(tags("Keep x <y, then z.\n")).toEqual([]);
    expect(tags("If a<b then\n")).toEqual(["unclosed:<b then"]);
    expect(tags("See [the <b](notes.md) part.\n")).toEqual([]);
    expect(tags("Write `<Callout type=\"tip\"` here.\n")).toEqual([]);
    expect(tags("Mail <ines@example.com and\n")).toEqual([]);
  });

  it("end at a table cell's edge", () => {
    const doc = "| A | B |\n|---|---|\n| <Badge label | x |\n";
    expect(tags(doc)).toEqual(["unclosed:<Badge label "]);
    expect(refusal(() => addComment(doc, sel(doc, "label"), T))).toBe("inside_tag");
    expect(addComment(doc, sel(doc, "x"), T).text).toBe(`| A | B |\n|---|---|\n| <Badge label | ${C}x${CC} |\n`);
  });

  it("stay quick in a long paragraph full of less-than signs", () => {
    const doc = `${"a <b, ".repeat(20000)}end.\n`;
    const started = Date.now();
    expect(addComment(doc, sel(doc, "end"), T).text.endsWith(`${C}end${CC}.\n`)).toBe(true);
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

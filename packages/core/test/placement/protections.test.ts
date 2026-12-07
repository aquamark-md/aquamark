// SPDX-License-Identifier: MIT
/** Placement around other tools' syntax: front matter and tags (spec 5, rules 9 and 10). */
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
import { analyse, tagLength } from "../../src/placement/structure.js";
import { AquaMarkError, type Range } from "../../src/types.js";

const T = "Pr0tecTok3n";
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

const FM = "---\ntitle: Launch plan\nowner: Ines Varga\n---\n\nThe launch is in May.\n";

describe("front matter", () => {
  it("is found only when the first line and a later line are exactly three dashes", () => {
    expect(analyse(FM).frontMatter).toEqual({ end: FM.indexOf("\n\nThe"), next: FM.indexOf("\nThe"), bodyStart: FM.indexOf("The") });
    expect(analyse("﻿---\na: 1\n---\nBody\n").frontMatter?.bodyStart).toBe("﻿---\na: 1\n---\n".length);
    expect(analyse("\n---\na: 1\n---\n").frontMatter).toBeNull();
    expect(analyse("--- \na: 1\n---\n").frontMatter).toBeNull();
    expect(analyse("---\na: 1\n...\n").frontMatter).toBeNull();
    expect(analyse("---\na: 1\n").frontMatter).toBeNull();
    expect(analyse("Title\n---\n").frontMatter).toBeNull();
  });

  it("closes at the first later dashes line, so a later one is ordinary Markdown", () => {
    const doc = "---\na: 1\n---\n\nText.\n\n---\n\nMore.\n";
    expect(analyse(doc).frontMatter?.end).toBe("---\na: 1\n---".length);
  });

  it("reads CRLF line endings", () => {
    const doc = "---\r\ntitle: Launch plan\r\n---\r\n\r\nBody text.\r\n";
    expect(refusal(() => addComment(doc, sel(doc, "Launch"), T))).toBe("inside_front_matter");
    expect(addComment(doc, sel(doc, "plan\r\n---\r\n\r\nBody"), T).text).toBe(`---\r\ntitle: Launch plan\r\n---\r\n\r\n${G}${C}Body${CC} text.\r\n`);
  });

  it("has a body's start even when the document ends at its closing line", () => {
    const doc = "---\ntitle: Launch plan\n---";
    expect(analyse(doc).frontMatter?.bodyStart).toBe(doc.length);
    expect(refusal(() => addComment(doc, { start: doc.length, end: doc.length }, T))).toBe("inside_front_matter");
  });

  it("moves a comment's start to the body's start in anchorRange, and leaves other ranges alone", () => {
    const r = anchorRange(FM, sel(FM, "Varga\n---\n\nThe launch"));
    expect(FM.slice(r.start, r.end)).toBe("The launch");
    expect(anchorRange(FM, sel(FM, "Launch plan"))).toEqual(sel(FM, "Launch plan"));
  });

  it("refuses points, ranges that stop short of the body, and every suggestion that starts in it", () => {
    expect(refusal(() => addComment(FM, { start: 0, end: 0 }, T))).toBe("inside_front_matter");
    expect(refusal(() => addComment(FM, sel(FM, "Varga\n---\n\n"), T))).toBe("inside_front_matter");
    expect(refusal(() => addSuggestion(FM, sel(FM, "Varga\n---\n\nThe"), "The", T))).toBe("inside_front_matter");
    expect(refusal(() => addSuggestion(FM, sel(FM, "\n\nThe", true), "Draft. ", T))).toBe("inside_front_matter");
  });

  it("places a suggestion at the body's first line as usual", () => {
    const placed = addSuggestion(FM, sel(FM, "The launch"), "Our launch", T);
    expect(placed.text.startsWith("---\ntitle: Launch plan\nowner: Ines Varga\n---\n\n&#8288;<!--mica:s-:")).toBe(true);
    expect(accept(placed.text, T)).toBe(FM.replace("The launch", "Our launch"));
    expect(reject(placed.text, T)).toBe(FM);
  });

  it("leaves markers already in front matter to readers, and never guards them", () => {
    const doc = `---\n${C}title: Launch plan${CC}\n---\n\nBody text.\n`;
    expect(strip(doc)).toBe("---\ntitle: Launch plan\n---\n\nBody text.\n");
    expect(unguardedMarkers(doc)).toEqual([]);
    expect(addMissingGuards(doc)).toEqual({ text: doc, added: 0 });
  });

  it("finds no table, fence or link in front matter", () => {
    const doc = "---\na | b\n--|--\nlink: [x](y.md)\n```\n---\n\nBody.\n";
    const s = analyse(doc);
    expect(s.tables).toEqual([]);
    expect(s.fences).toEqual([]);
    expect(s.inlineBlocks.every((b) => b.start >= doc.indexOf("Body"))).toBe(true);
  });
});

describe("tags", () => {
  it("recognizes open, closing and self-closing tags, dotted names and attributes over lines", () => {
    expect(tagLength('<Callout type="tip" title="Note">x')).toBe('<Callout type="tip" title="Note">'.length);
    expect(tagLength("</Callout>")).toBe(10);
    expect(tagLength('<Badge label="new" />')).toBe(21);
    expect(tagLength("<Tabs.Item>")).toBe(11);
    expect(tagLength("<x-card open data-n=2 note='a b'>")).toBe("<x-card open data-n=2 note='a b'>".length);
    expect(tagLength('<Callout\n  type="tip">')).toBe(22);
  });

  it("does not take an autolink, a comment, a lone less-than sign or a malformed tag for one", () => {
    for (const s of ["<https://example.com>", "<!-- note -->", "< b", "<3", "<1a>", "<a b=>", "<a\n\nb>", "</a b>"]) {
      expect(tagLength(s)).toBe(0);
    }
  });

  it("grows a comment over a tag it cuts, and moves a point before it", () => {
    const doc = 'Read <Callout type="tip">this</Callout> now.\n';
    const r = anchorRange(doc, sel(doc, "tip"));
    expect(doc.slice(r.start, r.end)).toBe('<Callout type="tip">');
    expect(anchorRange(doc, sel(doc, "type", true))).toEqual({ start: 5, end: 5 });
    const across = anchorRange(doc, sel(doc, "is</Call"));
    expect(doc.slice(across.start, across.end)).toBe("is</Callout>");
  });

  it("takes a whole tag in a suggestion, and the new tag is whole too", () => {
    const doc = 'See <Badge label="new" /> here.\n';
    const r = suggestionRange(doc, sel(doc, "new"));
    expect(doc.slice(r.start, r.end)).toBe('<Badge label="new" />');
    const placed = addSuggestion(doc, sel(doc, "new"), "beta", T);
    expect(accept(placed.text, T)).toBe('See <Badge label="beta" /> here.\n');
    expect(reject(placed.text, T)).toBe(doc);
  });

  it("ignores tags in code spans and fences", () => {
    const doc = 'Write `<Callout type="tip">` here.\n\n```\n<Callout type="tip">\n```\n';
    expect(analyse(doc).fences).toHaveLength(1);
    const r = anchorRange(doc, sel(doc, "tip"));
    expect(doc.slice(r.start, r.end)).toBe('`<Callout type="tip">`');
  });

  it("guards a marker before a tag alone on its line only when that line continues a paragraph", () => {
    const quoted = '> Intro.\n>\n> <Callout type="tip">\n';
    expect(addComment(quoted, sel(quoted, "tip"), T).text).toBe(`> Intro.\n>\n> ${C}<Callout type="tip">${CC}\n`);
    const listed = '- <Callout type="tip">\n';
    expect(addComment(listed, sel(listed, "tip"), T).text).toBe(`- ${G}${C}<Callout type="tip">${CC}\n`);
    const trailing = 'Intro.\n\n<Badge label="new" /> is here.\n';
    expect(addComment(trailing, sel(trailing, "new"), T).text).toBe(`Intro.\n\n${G}${C}<Badge label="new" />${CC} is here.\n`);
  });
});

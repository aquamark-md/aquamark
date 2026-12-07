// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import {
  GUARD,
  GUARD_CHAR,
  TOKEN_ALPHABET,
  accept,
  closeMarker,
  isToken,
  markerHits,
  mintToken,
  openMarker,
  reject,
  remove,
  scan,
  shape,
  strip,
} from "../../src/markers/index.js";
import { AquaMarkError } from "../../src/types.js";

const T = "Qw3rty_Uio";
const U = "zx-CVbn9mL";

const c = (tok: string, inner: string): string => `<!--mica:c:${tok}-->${inner}<!--/mica:c:${tok}-->`;
const ins = (tok: string, inner: string): string => `<!--mica:s+:${tok}-->${inner}<!--/mica:s:${tok}-->`;
const del = (tok: string, inner: string): string => `<!--mica:s-:${tok}-->${inner}<!--/mica:s:${tok}-->`;

describe("tokens", () => {
  it("accepts 6 to 32 characters of the alphabet", () => {
    expect(isToken("abcdef")).toBe(true);
    expect(isToken("a".repeat(32))).toBe(true);
    expect(isToken("A-b_9z")).toBe(true);
    expect(isToken("abcde")).toBe(false);
    expect(isToken("a".repeat(33))).toBe(false);
    expect(isToken("abc def")).toBe(false);
    expect(isToken("abcdéf")).toBe(false);
    expect(isToken("")).toBe(false);
  });

  it("mints well-formed tokens of the asked length", () => {
    for (const n of [10, 12, 32]) {
      const t = mintToken(n);
      expect(t).toHaveLength(n);
      expect(isToken(t)).toBe(true);
    }
    expect(mintToken()).toHaveLength(12);
  });

  it("maps every byte onto the alphabet", () => {
    const bytes = Uint8Array.from({ length: 10 }, (_, i) => i * 37);
    const t = mintToken(10, () => bytes);
    expect([...t].every((ch) => TOKEN_ALPHABET.includes(ch))).toBe(true);
    expect(mintToken(10, () => new Uint8Array(10))).toBe("AAAAAAAAAA");
    expect(mintToken(10, () => new Uint8Array(10).fill(255))).toBe("----------");
  });

  it("differs between calls", () => {
    const seen = new Set(Array.from({ length: 200 }, () => mintToken()));
    expect(seen.size).toBe(200);
  });

  it("refuses lengths outside 10 to 32 and short random sources", () => {
    expect(() => mintToken(9)).toThrow(AquaMarkError);
    expect(() => mintToken(33)).toThrow(AquaMarkError);
    expect(() => mintToken(10.5)).toThrow(AquaMarkError);
    expect(() => mintToken(10, () => new Uint8Array(3))).toThrow(AquaMarkError);
  });
});

describe("marker text", () => {
  it("spells open and close markers", () => {
    expect(openMarker("c", T)).toBe(`<!--mica:c:${T}-->`);
    expect(openMarker("s+", T)).toBe(`<!--mica:s+:${T}-->`);
    expect(openMarker("s-", T)).toBe(`<!--mica:s-:${T}-->`);
    expect(closeMarker("c", T)).toBe(`<!--/mica:c:${T}-->`);
    expect(closeMarker("s", T)).toBe(`<!--/mica:s:${T}-->`);
  });

  it("refuses a bad token, kind or family", () => {
    expect(() => openMarker("c", "bad")).toThrow(AquaMarkError);
    expect(() => closeMarker("s", "has space!")).toThrow(AquaMarkError);
    expect(() => openMarker("s" as never, T)).toThrow(AquaMarkError);
    expect(() => closeMarker("s+" as never, T)).toThrow(AquaMarkError);
  });
});

describe("scan", () => {
  it("reports offsets in UTF-16 units around non-ASCII text", () => {
    const text = `é 🌍 ${c(T, "ñ😀")} fin`;
    const [seg] = scan(text).segments;
    expect(seg).toBeDefined();
    expect(text.slice(seg!.start, seg!.end)).toBe(c(T, "ñ😀"));
    expect(text.slice(seg!.innerStart, seg!.innerEnd)).toBe("ñ😀");
  });

  it("ignores spellings outside the grammar", () => {
    const text = [
      `<!-- mica:c:${T} -->`,
      `<!--mica:c:short-->`,
      `<!--mica:x:${T}-->`,
      `<!--MICA:c:${T}-->`,
      `<!--/mica:s+:${T}-->`,
    ].join(" ");
    const r = scan(text);
    expect(r.segments).toEqual([]);
    expect(r.orphans).toEqual([]);
    expect(strip(text)).toBe(text);
  });

  it("pairs crossing pairs of different tokens", () => {
    const text = `<!--mica:c:${T}-->a<!--mica:c:${U}-->b<!--/mica:c:${T}-->c<!--/mica:c:${U}-->`;
    const r = scan(text);
    expect(r.segments.map((s) => [s.token, s.inner])).toEqual([
      [T, `a<!--mica:c:${U}-->b`],
      [U, `b<!--/mica:c:${T}-->c`],
    ]);
    expect(strip(text)).toBe("abc");
  });

  it("pairs same-token markers by a stack", () => {
    const text = `<!--mica:s+:${T}-->a<!--mica:s+:${T}-->b<!--/mica:s:${T}--><!--/mica:s:${T}-->`;
    const r = scan(text);
    expect(r.segments.map((s) => s.inner)).toEqual([`a<!--mica:s+:${T}-->b<!--/mica:s:${T}-->`, "b"]);
    // Two insertions with one token are in no shape of spec 4.3.
    expect(shape(text, T)).toBeNull();
    expect(accept(text, T)).toBeNull();
    expect(remove(text, T)).toBe("ab");
  });

  it("reports an extra close of an opened token as an orphan", () => {
    const text = `${c(T, "x")}<!--/mica:c:${T}-->`;
    const r = scan(text);
    expect(r.segments).toHaveLength(1);
    expect(r.orphans.map((o) => o.marker)).toEqual([`<!--/mica:c:${T}-->`]);
  });

  it("leaves a close marker alone when its token is never opened", () => {
    const text = `a<!--/mica:s:${T}-->b ${c(U, "x")}`;
    expect(scan(text).orphans).toEqual([]);
    expect(strip(text)).toBe(`a<!--/mica:s:${T}-->b x`);
    expect(remove(text, T)).toBeNull();
  });
});

describe("operations", () => {
  it("are byte-clean: nothing but markers and decided text changes", () => {
    const head = "# Plan\r\n\r\n  Keep   these\tbytes  \r\n";
    const text = `${head}${del(T, "old")}${ins(T, "new")}\r\ntail\r\n`;
    expect(accept(text, T)).toBe(`${head}new\r\ntail\r\n`);
    expect(reject(text, T)).toBe(`${head}old\r\ntail\r\n`);
    expect(remove(text, T)).toBe(`${head}oldnew\r\ntail\r\n`);
    expect(strip(text)).toBe(`${head}oldnew\r\ntail\r\n`);
  });

  it("keep CRLF line endings inside suggestions", () => {
    const text = `a\r\n${del(T, "one\r\ntwo\r\n")}b\r\n`;
    expect(shape(text, T)).toEqual({ kind: "delete", deleted: "one\r\ntwo\r\n", inserted: "" });
    expect(accept(text, T)).toBe("a\r\nb\r\n");
    expect(reject(text, T)).toBe("a\r\none\r\ntwo\r\nb\r\n");
  });

  it("handle non-ASCII text", () => {
    const text = `Grüße ${del(T, "alte")}${ins(T, "neue 🌱")} Welt`;
    expect(shape(text, T)).toEqual({ kind: "replace", deleted: "alte", inserted: "neue 🌱" });
    expect(accept(text, T)).toBe("Grüße neue 🌱 Welt");
    expect(reject(text, T)).toBe("Grüße alte Welt");
  });

  it("keep a comment nested in an accepted insertion", () => {
    const text = ins(T, `a ${c(U, "b")} c`);
    expect(accept(text, T)).toBe(`a ${c(U, "b")} c`);
    expect(reject(text, T)).toBe("");
    expect(remove(text, U)).toBe(ins(T, "a b c"));
  });

  it("leave other tokens' markers in place", () => {
    const text = `${ins(T, "x")} ${del(U, "y")}`;
    expect(accept(text, T)).toBe(`x ${del(U, "y")}`);
    expect(reject(text, U)).toBe(`${ins(T, "x")} y`);
  });

  it("do not treat a separated s- and s+ as a replacement", () => {
    const text = `${del(T, "old")} ${ins(T, "new")}`;
    expect(shape(text, T)).toBeNull();
    expect(accept(text, T)).toBeNull();
    expect(reject(text, T)).toBeNull();
    expect(remove(text, T)).toBe("old new");
  });

  it("do not treat s+ before s- as a replacement", () => {
    const text = `${ins(T, "new")}${del(T, "old")}`;
    expect(shape(text, T)).toBeNull();
  });

  it("answer null for an absent token", () => {
    const text = c(T, "x");
    for (const op of [accept, reject, remove]) expect(op(text, U)).toBeNull();
    expect(shape(text, U)).toBeNull();
  });

  it("decide an empty insertion and a point comment", () => {
    const text = `a${ins(T, "")}b${c(U, "")}c`;
    expect(shape(text, T)).toEqual({ kind: "insert", deleted: "", inserted: "" });
    expect(accept(text, T)).toBe(`ab${c(U, "")}c`);
    expect(strip(text)).toBe("abc");
  });

  it("strip is idempotent and removes orphans", () => {
    const text = `a<!--mica:c:${T}-->b ${ins(U, "c")}`;
    expect(strip(text)).toBe("ab c");
    expect(strip(strip(text))).toBe("ab c");
  });
});

describe("guards (spec 4.6)", () => {
  const G = GUARD;

  it("is the entity for U+2060, seven characters long", () => {
    expect(G).toBe("&#8288;");
    expect(G.length).toBe(7);
    expect(GUARD_CHAR).toBe("\u2060");
  });

  it("counts a guard as part of the marker after it, in either form", () => {
    for (const g of [G, GUARD_CHAR]) {
      const doc = `One.\n${g}${c(T, "Two")} three.`;
      const found = scan(doc);
      expect(found.segments).toHaveLength(1);
      const seg = found.segments[0]!;
      expect(seg.start).toBe(5);
      expect(seg.inner).toBe("Two");
      expect(doc.slice(seg.start, seg.innerStart)).toBe(`${g}<!--mica:c:${T}-->`);
      expect(markerHits(doc)[0]?.guard).toBe(g.length);
      expect(markerHits(doc)[1]?.guard).toBe(0);
    }
  });

  it("takes the guard with the marker in strip and remove", () => {
    for (const g of [G, GUARD_CHAR]) {
      const doc = `One.\n${g}${c(T, "Two")} three.`;
      expect(strip(doc)).toBe("One.\nTwo three.");
      expect(remove(doc, T)).toBe("One.\nTwo three.");
    }
  });

  it("takes the guard with the marker in accept and reject, for every shape", () => {
    for (const g of [G, GUARD_CHAR]) {
      const insertion = `Line one\n${g}${ins(T, "new ")}line two`;
      expect(accept(insertion, T)).toBe("Line one\nnew line two");
      expect(reject(insertion, T)).toBe("Line one\nline two");
      const deletion = `Line one\n${g}${del(T, "old ")}line two`;
      expect(accept(deletion, T)).toBe("Line one\nline two");
      expect(reject(deletion, T)).toBe("Line one\nold line two");
      const replacement = `- ${g}${del(T, "Draft")}${ins(T, "Final")} figures`;
      expect(shape(replacement, T)).toEqual({ kind: "replace", deleted: "Draft", inserted: "Final" });
      expect(accept(replacement, T)).toBe("- Final figures");
      expect(reject(replacement, T)).toBe("- Draft figures");
    }
  });

  it("keeps a guard before a close marker out of the inner text", () => {
    const doc = `<!--mica:c:${T}-->One.\n${G}<!--/mica:c:${T}-->Two.`;
    expect(scan(doc).segments[0]?.inner).toBe("One.\n");
    expect(strip(doc)).toBe("One.\nTwo.");
  });

  it("includes the guard in an orphan's text and removes it with the orphan", () => {
    const doc = `One.\n${G}<!--mica:c:${T}-->Two.`;
    expect(scan(doc).orphans).toEqual([{ token: T, start: 5, end: 5 + G.length + `<!--mica:c:${T}-->`.length, marker: `${G}<!--mica:c:${T}-->` }]);
    expect(strip(doc)).toBe("One.\nTwo.");
    expect(remove(doc, T)).toBe("One.\nTwo.");
  });

  it("takes only the guard immediately before a marker", () => {
    const doc = `${G}${G}${c(T, "x")} and ${G} alone`;
    expect(strip(doc)).toBe(`${G}x and ${G} alone`);
    expect(remove(doc, T)).toBe(`${G}x and ${G} alone`);
  });

  it("leaves a guard before a close marker that is not a marker", () => {
    const doc = `Text ${G}<!--/mica:c:${T}--> here`;
    expect(strip(doc)).toBe(doc);
    expect(scan(doc).orphans).toEqual([]);
  });

  it("leaves another token's guard alone", () => {
    const doc = `${G}${c(U, "One")}\n${G}${ins(T, "Two")} three`;
    expect(accept(doc, T)).toBe(`${G}${c(U, "One")}\nTwo three`);
    expect(remove(doc, U)).toBe(`One\n${G}${ins(T, "Two")} three`);
  });
});

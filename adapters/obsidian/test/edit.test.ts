// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { changedSpan } from "../src/edit";

function apply(before: string, after: string): string {
  const s = changedSpan(before, after);
  return s ? before.slice(0, s.from) + s.insert + before.slice(s.to) : before;
}

describe("changedSpan", () => {
  it("covers only what changed", () => {
    expect(changedSpan("abc", "abc")).toBeNull();
    expect(changedSpan("The fair opens.", "The <!--mica:c:k-->fair<!--/mica:c:k--> opens.")).toEqual({ from: 4, to: 8, insert: "<!--mica:c:k-->fair<!--/mica:c:k-->" });
    expect(changedSpan("aXb", "ab")).toEqual({ from: 1, to: 2, insert: "" });
    expect(changedSpan("aaa", "aaaa")).toEqual({ from: 3, to: 3, insert: "a" });
  });

  it("never splits a surrogate pair, and always rebuilds the new text", () => {
    const cases: [string, string][] = [
      ["x\u{1F600}y", "x\u{1F601}y"],
      ["\u{1F600}", "\u{1F601}"],
      ["a\u{1F600}", "a\u{1F600}\u{1F600}"],
      ["", "new"],
      ["old", ""],
      ["abcabc", "abc"],
    ];
    for (const [b, a] of cases) {
      const s = changedSpan(b, a);
      expect(apply(b, a)).toBe(a);
      if (s) {
        for (const at of [s.from, s.to]) {
          const code = b.charCodeAt(at);
          expect(code >= 0xdc00 && code <= 0xdfff).toBe(false);
        }
      }
    }
  });
});

// SPDX-License-Identifier: MIT
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "../../src/recipes/index.js";
import { utf8Bytes } from "../../src/recipes/sha256.js";

const reference = (s: string): string => createHash("sha256").update(s, "utf8").digest("hex");

describe("sha256Hex", () => {
  it("matches the published test vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq")).toBe(
      "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1",
    );
    expect(
      sha256Hex(
        "abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu",
      ),
    ).toBe("cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1");
  });

  it("hashes a million characters", () => {
    expect(sha256Hex("a".repeat(1_000_000))).toBe("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0");
  });

  it("handles every length around the block and padding boundaries", () => {
    for (let n = 0; n <= 200; n++) {
      const s = "x".repeat(n);
      expect(sha256Hex(s)).toBe(reference(s));
    }
  });

  it("hashes the UTF-8 bytes of non-ASCII text", () => {
    for (const s of ["é", "café", "東京", "😀", "a\u0000b", "Résumé — 東京 😀 \u{10FFFF}", "ÿĀ߿ࠀ￿"]) {
      expect(sha256Hex(s)).toBe(reference(s));
    }
  });

  it("encodes a lone surrogate as U+FFFD", () => {
    expect(Array.from(utf8Bytes("\ud800"))).toEqual([0xef, 0xbf, 0xbd]);
    expect(Array.from(utf8Bytes("a\udc00b"))).toEqual([0x61, 0xef, 0xbf, 0xbd, 0x62]);
    expect(sha256Hex("x\ud83dy")).toBe(reference("x\ud83dy"));
  });

  it("agrees with a reference on varied strings", () => {
    let seed = 7;
    const next = (n: number): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    const pool = ["a", "Z", " ", "\n", "\r\n", "é", "ß", "東", "😀", "\u0000", "~", "`"];
    for (let i = 0; i < 300; i++) {
      let s = "";
      const len = next(300);
      for (let j = 0; j < len; j++) s += pool[next(pool.length)];
      expect(sha256Hex(s)).toBe(reference(s));
    }
  });
});

// SPDX-License-Identifier: MIT
/**
 * The storage contract against the folder backend, through a fake of the
 * browser's File System Access interface. The origin-private backend runs
 * the same cases in a real browser (e2e/), and the HTTP backend runs them
 * against the local server.
 */
import { describe, expect, it } from "vitest";
import { handleStorage, holdsAt } from "../src/storage/handle.js";
import { fakeRoot, seedFake } from "./fake-handles.js";
import { contractCases, type Factory } from "./storage-contract.js";

const folderBackend: Factory = async () => {
  const root = fakeRoot();
  return { storage: handleStorage(root), seed: (p, d) => seedFake(root, p, d) };
};

describe("storage contract: folder backend (fake browser interface)", () => {
  for (const c of contractCases) {
    it(c.name, async () => {
      await c.run(await folderBackend());
    });
  }
});

describe("holdsAt", () => {
  const b = (s: string): Uint8Array => new TextEncoder().encode(s);
  it("finds a chunk at or after an offset", () => {
    expect(holdsAt(b("abcabc"), b("bc"), 2)).toBe(true);
    expect(holdsAt(b("abcabc"), b("ab"), 4)).toBe(false);
    expect(holdsAt(b("abc"), b(""), 3)).toBe(true);
  });
});

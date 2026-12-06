// SPDX-License-Identifier: MIT
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { isAnchored } from "../../src/threads/index.js";

const casesDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../conformance/cases/threads");
const cases = fs
  .readdirSync(casesDir)
  .filter((name) => fs.existsSync(path.join(casesDir, name, "input.json")))
  .map((name) => ({
    input: JSON.parse(fs.readFileSync(path.join(casesDir, name, "input.json"), "utf8")) as { op: string; name: string; doc: string; token: string },
    expected: JSON.parse(fs.readFileSync(path.join(casesDir, name, "expected.json"), "utf8")) as { anchored: boolean },
  }))
  .filter((c) => c.input.op === "anchored");

describe("isAnchored", () => {
  it("has cases to run", () => {
    expect(cases.length).toBeGreaterThan(0);
  });
  for (const c of cases) {
    it(c.input.name, () => {
      expect(isAnchored(c.input.doc, c.input.token)).toBe(c.expected.anchored);
    });
  }
});

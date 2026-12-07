// SPDX-License-Identifier: MIT
/**
 * The package's own rules: no runtime dependency outside @aquamark, every
 * development dependency pinned to an exact version with a licence that
 * allows MIT distribution, and the notices file up to date.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";

const pkgDir = new URL("..", import.meta.url);
const pkg = JSON.parse(fs.readFileSync(new URL("package.json", pkgDir), "utf8")) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  files?: string[];
};

const ALLOWED_LICENCES = new Set(["MIT", "ISC", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "0BSD"]);

describe("the package", () => {
  it("has no runtime dependency outside @aquamark", () => {
    const runtime = { ...pkg.dependencies, ...pkg.peerDependencies, ...pkg.optionalDependencies };
    for (const name of Object.keys(runtime)) expect(name.startsWith("@aquamark/"), name).toBe(true);
  });

  it("pins every development dependency to an exact version", () => {
    for (const [name, range] of Object.entries(pkg.devDependencies ?? {})) {
      if (range.startsWith("workspace:")) continue;
      expect(/^\d+\.\d+\.\d+$/.test(range), `${name}@${range}`).toBe(true);
    }
  });

  it("uses only development dependencies whose licence allows MIT distribution", () => {
    for (const [name, range] of Object.entries(pkg.devDependencies ?? {})) {
      if (range.startsWith("workspace:")) continue;
      const dep = JSON.parse(fs.readFileSync(new URL(`node_modules/${name}/package.json`, pkgDir), "utf8")) as { license?: string; version: string };
      expect(dep.version, name).toBe(range);
      expect(ALLOWED_LICENCES.has(dep.license ?? ""), `${name}: ${dep.license}`).toBe(true);
    }
  });

  it("ships an up-to-date notices file", () => {
    expect(pkg.files).toContain("THIRD-PARTY-NOTICES.md");
    const out = execFileSync(process.execPath, ["scripts/notices.mjs", "--check"], { cwd: pkgDir, encoding: "utf8" });
    expect(out).toContain("notices: ok");
  });
});

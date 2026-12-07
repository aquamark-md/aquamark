// SPDX-License-Identifier: MIT
/**
 * Check packed packages before anyone publishes them.
 *
 * For every .tgz in the folder given: the archive holds a license, a readme,
 * package.json and the built output; it holds no tests, sources, fixtures,
 * conformance adapters or source maps; no file mentions a source map or an
 * absolute local path; and package.json carries the fields a public release
 * needs.
 *
 * Usage: node scripts/check-pack.mjs <folder of .tgz files>
 * Reports file names and rule names only.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: check-pack.mjs <folder of .tgz files>");
  process.exit(2);
}
const tarballs = fs.readdirSync(dir).filter((f) => f.endsWith(".tgz")).sort();
if (!tarballs.length) {
  console.error("check-pack: no .tgz files found");
  process.exit(1);
}

const REQUIRED = ["package/package.json", "package/LICENSE", "package/README.md", "package/dist/index.js"];
const FORBIDDEN = [
  { rule: "source map", re: /\.map$/ },
  { rule: "test file", re: /(^|\/)(test|tests|__tests__)\/|\.test\.[cm]?[jt]s$/ },
  { rule: "source file", re: /^package\/src\// },
  { rule: "fixture", re: /(^|\/)fixtures?\// },
  { rule: "conformance adapter", re: /^package\/dist\/(conformance\/|[^/]+\/conformance\.)/ },
  { rule: "build info", re: /\.tsbuildinfo$|(^|\/)tsconfig[^/]*\.json$/ },
];
const CONTENT = [
  { rule: "source map comment", re: /sourceMappingURL=/ },
  { rule: "absolute local path", re: /(?:\/Users\/|\/home\/[a-z]|\/private\/var\/|file:\/\/\/|[A-Z]:\\\\Users)/ },
];

let failed = 0;
const fail = (file, what) => {
  console.error(`${file}: ${what}`);
  failed++;
};

for (const tgz of tarballs) {
  const entries = execFileSync("tar", ["tzf", path.join(dir, tgz)], { encoding: "utf8" }).split("\n").filter(Boolean);
  for (const req of REQUIRED) if (!entries.includes(req)) fail(tgz, `missing ${req.slice("package/".length)}`);
  for (const entry of entries) {
    for (const { rule, re } of FORBIDDEN) if (re.test(entry)) fail(tgz, `${rule}: ${entry.slice("package/".length)}`);
  }

  const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-pack-"));
  try {
    execFileSync("tar", ["xzf", path.join(dir, tgz), "-C", out]);
    const root = path.join(out, "package");
    for (const entry of entries) {
      const file = path.join(out, entry);
      if (!fs.statSync(file).isFile()) continue;
      const text = fs.readFileSync(file, "utf8");
      for (const { rule, re } of CONTENT) if (re.test(text)) fail(tgz, `${rule} in ${entry.slice("package/".length)}`);
    }
    const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    if (!/^@aquamark\/[a-z0-9-]+$/.test(pkg.name ?? "")) fail(tgz, "name is not under the @aquamark scope");
    if (pkg.license !== "MIT") fail(tgz, "license is not MIT");
    if (!pkg.repository?.url || !pkg.repository?.directory) fail(tgz, "repository needs url and directory");
    if (!pkg.engines?.node) fail(tgz, "engines.node is missing");
    if (!pkg.exports) fail(tgz, "exports is missing");
    if (pkg.publishConfig?.access !== "public") fail(tgz, "publishConfig.access is not public");
    if (pkg.publishConfig?.provenance !== true) fail(tgz, "publishConfig.provenance is not true");
    for (const [name, range] of Object.entries({ ...pkg.dependencies, ...pkg.peerDependencies })) {
      if (String(range).startsWith("workspace:")) fail(tgz, `dependency ${name} still has a workspace range`);
    }
    for (const bin of Object.values(typeof pkg.bin === "string" ? { x: pkg.bin } : (pkg.bin ?? {}))) {
      const file = path.join(root, bin);
      if (!fs.existsSync(file)) fail(tgz, `bin ${bin} is missing`);
      else if (!fs.readFileSync(file, "utf8").startsWith("#!/usr/bin/env node\n")) fail(tgz, `bin ${bin} has no node shebang`);
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}
if (failed) process.exit(1);
console.log(`packs: ok (${tarballs.length} checked)`);

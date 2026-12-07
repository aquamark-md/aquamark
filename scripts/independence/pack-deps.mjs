// SPDX-License-Identifier: MIT
/**
 * Pack the MCP server's production dependencies from the registry, at the
 * exact versions the lockfile resolves, into a folder, so that the server can
 * later be installed from that folder alone with no network.
 *
 * Run from the repository root after `pnpm install`. Workspace packages are
 * skipped: pack them with `pnpm pack` into the same folder.
 *
 * Usage: node scripts/independence/pack-deps.mjs <folder>
 * Output names packages and versions only.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const dest = process.argv[2];
if (!dest) {
  console.error("usage: pack-deps.mjs <folder>");
  process.exit(2);
}
fs.mkdirSync(dest, { recursive: true });

const listed = JSON.parse(
  execFileSync("pnpm", ["--filter", "@aquamark/mcp", "list", "--prod", "--depth", "Infinity", "--json"], { encoding: "utf8" }),
);
const wanted = new Map();
function walk(deps) {
  for (const [name, info] of Object.entries(deps ?? {})) {
    if (!String(info.version).startsWith("link:")) wanted.set(`${name}@${info.version}`, { name, version: info.version });
    walk(info.dependencies);
  }
}
for (const pkg of listed) walk(pkg.dependencies);
if (wanted.size === 0) {
  console.error("pack-deps: no registry dependencies found");
  process.exit(1);
}

for (const spec of [...wanted.keys()].sort()) {
  execFileSync("npm", ["pack", spec, "--pack-destination", path.resolve(dest), "--silent"], { stdio: ["ignore", "ignore", "inherit"] });
  console.log(`packed ${spec}`);
}
console.log(`pack-deps: ${wanted.size} package(s)`);

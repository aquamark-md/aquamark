// SPDX-License-Identifier: MIT
/**
 * Write packages/core/src/recipes/zones.generated.ts: every Zone and Link name
 * of the IANA Time Zone Database, sorted, and the database release they come
 * from. Recipes check `timezone` against this list (spec 9.1).
 *
 * Usage: node scripts/generate-zones.mjs [<source>] [--check]
 *
 * <source> is one of:
 *
 * - nothing: the `tzdata` package installed as a development dependency of
 *   this repository (its `timezone-data.json`, which records the release in
 *   `version`, keeps Zones as rule lists and Links as strings);
 * - that package's folder, or its `timezone-data.json`;
 * - a folder holding the database's own source files, as published by IANA
 *   in tzdata<release>.tar.gz: `version` and the region files (africa,
 *   antarctica, asia, australasia, backward, etcetera, europe, factory,
 *   northamerica, southamerica); `backzone` is not read;
 * - a `tzdata.zi` file, or a folder holding one (its first line is
 *   `# version <release>`).
 *
 * To move to a new release, update the pinned `tzdata` version in the root
 * package.json (or point this script at a newer source), run it, and commit
 * the data file with a changeset for @aquamark/core.
 *
 * With --check, nothing is written: the script exits with status 1 when the
 * data file differs from what the source gives.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "packages/core/src/recipes/zones.generated.ts");
const REGIONS = ["africa", "antarctica", "asia", "australasia", "backward", "etcetera", "europe", "factory", "northamerica", "southamerica"];
const NAME = /^[A-Z][A-Za-z0-9_+-]*(?:\/[A-Z][A-Za-z0-9_+-]*)*$/;
const RELEASE = /^\d{4}[a-z]+$/;

function fail(message) {
  console.error(`generate-zones: ${message}`);
  process.exit(1);
}

/** Zone and Link names from zic input text: `Zone NAME ...` and `Link TARGET NAME`, or `Z` and `L` in tzdata.zi. */
function namesFromText(text) {
  const names = [];
  for (const raw of text.split("\n")) {
    const fields = raw.replace(/#.*/, "").trim().split(/\s+/);
    if (fields[0] === "Zone" || fields[0] === "Z") names.push(fields[1]);
    else if (fields[0] === "Link" || fields[0] === "L") names.push(fields[2]);
  }
  return names;
}

function fromPackageJson(file) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  if (typeof data.zones !== "object" || data.zones === null) fail(`${path.basename(file)} has no zones`);
  return { release: String(data.version ?? ""), names: Object.keys(data.zones) };
}

function fromZi(file) {
  const text = fs.readFileSync(file, "utf8");
  return { release: /^# version (\S+)/.exec(text)?.[1] ?? "", names: namesFromText(text) };
}

function fromSourceFolder(dir) {
  const names = [];
  for (const region of REGIONS) {
    const file = path.join(dir, region);
    if (!fs.existsSync(file)) fail(`the source folder has no ${region} file`);
    names.push(...namesFromText(fs.readFileSync(file, "utf8")));
  }
  return { release: fs.readFileSync(path.join(dir, "version"), "utf8").trim(), names };
}

function read(source) {
  if (!source) {
    const require = createRequire(path.join(ROOT, "package.json"));
    return fromPackageJson(require.resolve("tzdata/timezone-data.json"));
  }
  const p = path.resolve(source);
  if (!fs.existsSync(p)) fail("the source does not exist");
  if (fs.statSync(p).isDirectory()) {
    if (fs.existsSync(path.join(p, "timezone-data.json"))) return fromPackageJson(path.join(p, "timezone-data.json"));
    if (fs.existsSync(path.join(p, "tzdata.zi"))) return fromZi(path.join(p, "tzdata.zi"));
    if (fs.existsSync(path.join(p, "version"))) return fromSourceFolder(p);
    fail("the source folder holds no timezone-data.json, tzdata.zi or version file");
  }
  return p.endsWith(".json") ? fromPackageJson(p) : fromZi(p);
}

const args = process.argv.slice(2);
const check = args.includes("--check");
const source = args.find((a) => a !== "--check");
const { release, names } = read(source);
if (!RELEASE.test(release)) fail("the source does not record a database release");
const sorted = [...new Set(names)].sort();
if (sorted.length < 400) fail(`only ${sorted.length} names found`);
const odd = sorted.filter((n) => !NAME.test(n) || n.length > 64);
if (odd.length) fail(`${odd.length} names do not have the shape of a zone name`);

const text = [
  "// SPDX-License-Identifier: MIT",
  `export const TIME_ZONE_RELEASE = ${JSON.stringify(release)};`,
  "",
  `export const TIME_ZONE_NAMES: readonly string[] = [`,
  ...sorted.map((n) => `  ${JSON.stringify(n)},`),
  "];",
  "",
].join("\n");

if (check) {
  const current = fs.existsSync(OUT) ? fs.readFileSync(OUT, "utf8") : "";
  if (current !== text) fail(`${path.relative(ROOT, OUT)} is out of date: run node scripts/generate-zones.mjs`);
  console.log(`zones: ok (${sorted.length} names, release ${release})`);
} else {
  fs.writeFileSync(OUT, text);
  console.log(`zones: wrote ${sorted.length} names, release ${release}`);
}

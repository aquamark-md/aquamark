// SPDX-License-Identifier: MIT
/**
 * Build the plugin and gather what an install needs into dist/release/:
 * main.js, manifest.json and styles.css, plus the repository's LICENSE.
 * It only writes files in that folder: it creates no repository and no
 * release, and uploads nothing.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";
import { options } from "../esbuild.config.mjs";

const here = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(here, "dist", "release");

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
await esbuild.build(options({ outfile: path.join(out, "main.js") }));
for (const name of ["manifest.json", "styles.css"]) fs.copyFileSync(path.join(here, name), path.join(out, name));
fs.copyFileSync(path.join(here, "..", "..", "LICENSE"), path.join(out, "LICENSE"));

const manifest = JSON.parse(fs.readFileSync(path.join(here, "manifest.json"), "utf8"));
const versions = JSON.parse(fs.readFileSync(path.join(here, "versions.json"), "utf8"));
if (versions[manifest.version] !== manifest.minAppVersion) {
  console.error("release: versions.json does not map the manifest's version to its minAppVersion");
  process.exit(1);
}
const files = fs.readdirSync(out).sort();
console.log(`release: ${files.length} files in ${path.relative(process.cwd(), out) || "."}: ${files.join(", ")}`);

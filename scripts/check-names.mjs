// SPDX-License-Identifier: MIT
/**
 * Two names may appear only where the project's rules allow:
 *
 * - the copyright holder, read from LICENSE, only in LICENSE and NOTICE;
 * - the first implementation's name, read from the README's credit line, only
 *   in README.md and INTEGRATIONS.md (the lower-case syntax namespace is part
 *   of the format and is not checked);
 * - each product named in the "Planned" list of INTEGRATIONS.md, only in
 *   INTEGRATIONS.md, in pnpm-lock.yaml (where dependency package names
 *   appear), and in a file whose path, split on "/", has a segment equal to
 *   that name, ignoring case and a file extension (so a planned integration's
 *   own folder or note may name it).
 *
 * No such name is written in this file, so the check obeys its own rule.
 */
import fs from "node:fs";
import { isText, repoFiles } from "./lib.mjs";

const license = fs.readFileSync("LICENSE", "utf8");
const holder = /^Copyright \d{4} (.+)$/m.exec(license)?.[1]?.trim();
const credit = /^Created by the team behind (\S+)\.$/m.exec(fs.readFileSync("README.md", "utf8"))?.[1];
if (!holder) {
  console.error("check-names: no copyright line in LICENSE");
  process.exit(1);
}

const holderWord = holder.split(/\s+/)[0];
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const rules = [
  { what: "copyright holder", re: new RegExp(`(?<![\\p{L}\\p{N}_])${escape(holderWord)}(?![\\p{L}\\p{N}_])`, "iu"), allowed: ["LICENSE", "NOTICE"] },
];
if (credit) {
  rules.push({ what: "first implementation's name", re: new RegExp(`(?<![\\p{L}\\p{N}_./:-])${escape(credit)}(?![\\p{L}\\p{N}_])`, "u"), allowed: ["README.md", "INTEGRATIONS.md"] });
}

const integrations = fs.readFileSync("INTEGRATIONS.md", "utf8");
const planned = /^## Planned\n([\s\S]*?)(?=^#|^To add|(?![\s\S]))/m.exec(integrations)?.[1] ?? "";
for (const [, name] of planned.matchAll(/^- \*\*([^*]+)\*\*/gm)) {
  const own = name.toLowerCase();
  rules.push({
    what: "planned integration's name",
    re: new RegExp(`(?<![\\p{L}\\p{N}_])${escape(name)}(?![\\p{L}\\p{N}_])`, "iu"),
    allowed: ["INTEGRATIONS.md", "pnpm-lock.yaml"],
    allowedIn: (file) => file.split("/").some((segment) => segment.replace(/\.[^.]*$/, "").toLowerCase() === own),
  });
}

let failed = 0;
for (const file of repoFiles()) {
  const buf = fs.readFileSync(file);
  if (!isText(buf)) continue;
  const lines = buf.toString("utf8").split("\n");
  for (const rule of rules) {
    if (rule.allowed.includes(file) || rule.allowedIn?.(file)) continue;
    lines.forEach((line, i) => {
      if (rule.re.test(line)) {
        console.error(`${file}:${i + 1}: names the ${rule.what}`);
        failed++;
      }
    });
  }
}
if (credit) {
  const readmeHits = fs.readFileSync("README.md", "utf8").split("\n").filter((l) => rules[1].re.test(l));
  if (readmeHits.length !== 1) {
    console.error(`README.md: the first implementation's name must appear on exactly one line (found ${readmeHits.length})`);
    failed++;
  }
}
if (failed) process.exit(1);
console.log("names: ok");

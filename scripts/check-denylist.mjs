// SPDX-License-Identifier: MIT
/**
 * Check the repository, and optionally commit messages and pull request text,
 * against a private list of terms, as whole words, ignoring case.
 *
 * The list comes from the AQUAMARK_DENYLIST environment variable: one term per
 * line, lines starting with # ignored. When it is unset or empty the check is
 * skipped. A match is reported by location only; the term is never printed.
 *
 * Usage: node scripts/check-denylist.mjs [<base>..<head>]
 * PR_TITLE and PR_BODY, when set, are checked too.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { isText, repoFiles, wholeWord } from "./lib.mjs";

const raw = process.env.AQUAMARK_DENYLIST ?? "";
const terms = raw
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith("#"));
if (!terms.length) {
  console.log("denylist: no list configured, skipped");
  process.exit(0);
}
const patterns = terms.map(wholeWord);
const hits = (text) => patterns.some((re) => re.test(text));

const found = [];
for (const file of repoFiles()) {
  if (hits(file)) found.push(`path ${file}`);
  const buf = fs.readFileSync(file);
  if (!isText(buf)) continue;
  buf
    .toString("utf8")
    .split("\n")
    .forEach((line, i) => {
      if (hits(line)) found.push(`${file}:${i + 1}`);
    });
}
const range = process.argv[2];
if (range) {
  let r = range;
  const [base, head] = range.split("..");
  if (!base || /^0+$/.test(base)) r = `${head}~1..${head}`;
  let log = "";
  try {
    log = execFileSync("git", ["log", "--format=%H%x00%B%x00%an%x00%cn%x01", r], { encoding: "utf8" });
  } catch {
    log = "";
  }
  for (const entry of log.split("\x01")) {
    const [sha, ...rest] = entry.trim().split("\x00");
    if (sha && hits(rest.join("\n"))) found.push(`commit ${sha.slice(0, 10)}`);
  }
  for (const ref of execFileSync("git", ["branch", "-a", "--format=%(refname:short)"], { encoding: "utf8" }).split("\n")) {
    if (ref && hits(ref)) found.push("a branch name");
  }
}
if (process.env.PR_TITLE && hits(process.env.PR_TITLE)) found.push("pull request title");
if (process.env.PR_BODY && hits(process.env.PR_BODY)) found.push("pull request body");

if (found.length) {
  for (const where of found) console.error(`denylist: match in ${where}`);
  process.exit(1);
}
console.log(`denylist: ok (${terms.length} terms)`);

// SPDX-License-Identifier: MIT
/**
 * Check every commit in a range:
 *
 * - author and committer emails are noreply addresses of the code host;
 * - the message carries a Signed-off-by trailer and no other trailer.
 *
 * Usage: node scripts/check-commits.mjs <base>..<head>
 * A range whose base is all zeros, or missing, checks only <head>.
 */
import { execFileSync } from "node:child_process";

const NOREPLY = [/^[0-9]+\+[A-Za-z0-9-]+@users\.noreply\.github\.com$/, /^[A-Za-z0-9-]+@users\.noreply\.github\.com$/, /^noreply@github\.com$/];

const git = (...args) => execFileSync("git", args, { encoding: "utf8" });

let range = process.argv[2];
if (!range) {
  console.error("usage: check-commits.mjs <base>..<head>");
  process.exit(2);
}
const [base, head] = range.split("..");
if (!base || /^0+$/.test(base)) range = `${head}~1..${head}`;
let shas;
try {
  shas = git("rev-list", "--no-merges", range).split("\n").filter(Boolean);
} catch {
  shas = [head];
}

let failed = 0;
for (const sha of shas) {
  const [author, committer] = git("show", "-s", "--format=%ae%n%ce", sha).trim().split("\n");
  const message = git("show", "-s", "--format=%B", sha);
  const short = sha.slice(0, 10);
  for (const [role, email] of [["author", author], ["committer", committer]]) {
    if (!NOREPLY.some((re) => re.test(email ?? ""))) {
      console.error(`${short}: ${role} email is not a noreply address`);
      failed++;
    }
  }
  const trailers = execFileSync("git", ["interpret-trailers", "--parse"], { input: message, encoding: "utf8" })
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split(":")[0].trim());
  if (!trailers.some((t) => t.toLowerCase() === "signed-off-by")) {
    console.error(`${short}: no Signed-off-by line`);
    failed++;
  }
  const others = trailers.filter((t) => t.toLowerCase() !== "signed-off-by");
  if (others.length) {
    console.error(`${short}: trailers other than Signed-off-by are not allowed (${others.length} found)`);
    failed++;
  }
}
if (failed) process.exit(1);
console.log(`commits: ok (${shas.length} checked)`);

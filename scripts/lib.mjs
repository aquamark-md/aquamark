// SPDX-License-Identifier: MIT
/** Helpers shared by the repository checks. */
import { execFileSync } from "node:child_process";
import fs from "node:fs";

/** Files tracked by git, plus untracked files that are not ignored. */
export function repoFiles() {
  const out = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" });
  return out.split("\0").filter((f) => f && fs.existsSync(f) && fs.statSync(f).isFile());
}

/** A regular expression matching `term` as a whole word, ignoring case. */
export function wholeWord(term) {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, "iu");
}

export function isText(buf) {
  return !buf.subarray(0, 8000).includes(0);
}

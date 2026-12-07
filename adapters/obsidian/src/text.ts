// SPDX-License-Identifier: MIT
/**
 * Two helpers the command line uses to fill in an `anchor` line, kept the same
 * here so both tools write the same bytes: the heading above a place, and
 * cutting a string to a number of code points. Core does not export them.
 */
import { markers } from "@aquamark/core";

/** Cut `s` to at most `max` Unicode code points. */
export function clip(s: string, max: number): string {
  const points = [...s];
  return points.length <= max ? s : points.slice(0, max).join("");
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const SETEXT = /^ {0,3}(?:=+|-+)[ \t]*$/;

/**
 * The text of the nearest heading above `offset`, with markers removed and
 * trimmed, or `""` when there is none. ATX and setext headings count;
 * headings inside fenced code blocks do not.
 */
export function headingAt(doc: string, offset: number): string {
  const lines = doc.slice(0, offset).split("\n");
  // The line `offset` is on counts only up to `offset`, so a heading starts above it.
  lines.pop();
  let fence: { char: string; len: number } | null = null;
  let heading = "";
  let prev: string | null = null;
  for (const raw of lines) {
    const line = raw.replace(/\r$/, "");
    if (fence) {
      const m = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
      if (m && m[1]![0] === fence.char && m[1]!.length >= fence.len) fence = null;
      prev = null;
      continue;
    }
    const open = FENCE_OPEN.exec(line);
    if (open && !(open[1]![0] === "`" && open[2]!.includes("`"))) {
      fence = { char: open[1]![0]!, len: open[1]!.length };
      prev = null;
      continue;
    }
    const atx = ATX.exec(line);
    if (atx) {
      heading = atx[2] ?? "";
      prev = null;
      continue;
    }
    if (prev !== null && SETEXT.test(line)) {
      heading = prev;
      prev = null;
      continue;
    }
    prev = line.trim() === "" ? null : line.trim();
  }
  return markers.strip(heading).trim();
}

// SPDX-License-Identifier: MIT
/**
 * What the command's `check` reports, run in the browser over the storage
 * interface. The browser build points `@aquamark/cli/ops` at the `check`
 * module alone (see vite.config.ts): it reads only through the store it is
 * given, so nothing of the command that needs the local disk is bundled.
 */
import { check, type CheckResult, type CheckWarning, type Problem } from "@aquamark/cli/ops";
import type { FileStore } from "@aquamark/core";

export type { CheckResult, CheckWarning, Problem };

/** Check the documents and sidecars under `paths` (tree paths; `""` is the whole folder). */
export function runCheck(store: FileStore, paths: string[]): Promise<CheckResult> {
  return check({ root: "", store }, { paths });
}

const PROBLEMS: Record<string, string> = {
  orphan_marker: "A review mark has lost its partner.",
  ambiguous_sidecar: "More than one comments folder claims this document; someone must choose one.",
  manifest_needs_repair: "Its comments folder was found by its marks, not by its record; the record needs repair.",
  malformed_manifest: "A comments folder's record is missing or broken.",
  sidecar_without_document: "A comments folder names a document that is not there.",
  file_too_large: "The file is over its size limit and was not read.",
  malformed_line: "A line of the comments file cannot be read and is skipped.",
  line_over_bound: "A line of the comments file has a value over its size limit.",
  invalid_line: "A line of the comments file breaks the format's rules.",
  duplicate_line_id: "A line of the comments file reuses another line's id.",
  recipe_invalid: "The recipe block does not follow the format.",
  broken_link: "A link leads to a file that is not there.",
  ambiguous_link: "A link could lead to more than one file.",
  outside_link: "A link leads outside the folder.",
  unknown_section: "A link names a section the target does not have.",
  chart_policy: "A chart breaks the chart rules.",
  unsupported_document: "A review mark is in a file the format does not apply to.",
};

const WARNINGS: Record<string, string> = {
  unguarded_marker: "A review mark at the start of a line needs a guard character before it; the command's repair adds it.",
};

/** One finding in words. Never includes file content. */
export function problemWords(p: Problem | CheckWarning): string {
  const text = PROBLEMS[p.code] ?? WARNINGS[p.code] ?? p.code.replace(/_/g, " ");
  return p.detail ? `${text.replace(/\.$/, "")} (${p.detail.replace(/_/g, " ")}).` : text;
}

/** True for a warning: the file is valid, but a tool should fix it. */
export function isWarning(p: Problem | CheckWarning): p is CheckWarning {
  return p.code in WARNINGS;
}

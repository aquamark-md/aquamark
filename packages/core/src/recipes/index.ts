// SPDX-License-Identifier: MIT
/**
 * Recipes (spec 9): a fenced block that declares what should be updated in a
 * document, and when. This module parses the declaration and answers what a
 * run may do. It runs nothing.
 */
import { topLevelFences } from "./fences.js";
import { normalizeEol, parseBy as parseByValue, parseRecipe as parseRecipeBlock } from "./parse.js";
import { sha256Bytes, utf8Bytes } from "./sha256.js";
import { checkRunAction as checkAction, runPolicy as policyOf } from "./run.js";
import type { Recipe, RecipeBlock, RecipeErrorReason, RecipeParse, RunAction, RunDecision, RunPolicy } from "../types.js";

export { MAX_INSTRUCTIONS, MAX_NOTIFY, MAX_TIMES, parseEvery, parseNotify } from "./parse.js";
export { TIME_ZONE_NAMES, TIME_ZONE_RELEASE, ZONE_UNSUPPORTED, checkRunZone, isTimeZone, zoneSupported } from "./zones.js";
export { MAX_CREATED } from "./run.js";
export { dueAt, scheduledAfter, scheduledAtOrBefore, scheduledTimes, type DueInput, type DueResult, type Schedule } from "./schedule.js";
export {
  VIOLATION_ORDER,
  isDocumentPath,
  judgeRun,
  sidecarOf,
  withoutNewMarkers,
  type JudgeInput,
  type JudgedFile,
  type OutsideChange,
  type Verdict,
  type Violation,
} from "./judge.js";

/** The info string of a recipe fence. */
export const RECIPE_INFO = "mica-recipe";

/**
 * Every top-level fenced block whose info string is exactly `mica-recipe`,
 * read as CommonMark reads fences: backtick or tilde, up to three spaces of
 * indentation, spaces around the info string allowed, a longer fence holding a
 * shorter run, an unclosed block running to the end of the document.
 *
 * Only blocks that sit directly in the document count: a recipe fence inside
 * another fence, a block quote, a list item or an HTML block is not top-level.
 * Each block's `text` runs from the start of the opening fence line to the
 * end of the closing fence line, without that line's ending (for an unclosed
 * block, to the end of the document, without a final line ending); `end` is
 * past the closing line's ending, so `start` to `end` is what print removes.
 * `content` is the text between the fence lines, line endings as found.
 */
export function findRecipeBlocks(doc: string): RecipeBlock[] {
  return topLevelFences(doc)
    .filter((f) => f.info === RECIPE_INFO)
    .map((f) => ({
      text: doc.slice(f.start, f.textEnd),
      start: f.start,
      end: f.end,
      closed: f.closed,
      content: doc.slice(f.contentStart, f.contentEnd),
    }));
}

/** The document's recipe: its first recipe block (spec 9.1), or null. Later blocks are plain code. */
export function findRecipe(doc: string): RecipeBlock | null {
  return findRecipeBlocks(doc)[0] ?? null;
}

/** Parse a block's header and instructions under every rule of spec 9.1. */
export function parseRecipe(block: RecipeBlock): RecipeParse {
  return parseRecipeBlock(block);
}

/**
 * Parse a `by` value: one `HH:MM`; a list of up to 24 times at least an hour
 * apart (across midnight too); `hourly`; or `hourly HH:00-HH:00`. Times are
 * returned as `HH:MM`, sorted, without repeats.
 */
export function parseBy(value: string): { ok: true; times: string[] } | { ok: false; reason: RecipeErrorReason } {
  return parseByValue(value);
}

/**
 * For print and export (spec 9.4): remove every recipe block, each becoming
 * one blank line so the paragraphs around it never run together. Line endings
 * are kept as found.
 */
export function stripRecipes(doc: string): { text: string; removed: number } {
  const fences = topLevelFences(doc).filter((f) => f.info === RECIPE_INFO);
  let text = "";
  let at = 0;
  for (const f of fences) {
    text += doc.slice(at, f.start) + (f.openEol || lineEndingBefore(doc, f.start));
    at = f.end;
  }
  return { text: text + doc.slice(at), removed: fences.length };
}

/**
 * The approval hash of spec 9.2: lowercase hex SHA-256 of the block's exact
 * text, from its opening fence line through its closing fence line, with line
 * endings normalized to LF.
 *
 * The closing fence line's own line ending is not part of the block, so
 * adding or removing a final newline after a block at the end of a document
 * does not void its approval; every byte from the first backtick or tilde (and
 * the indentation before it) to the end of the closing fence is covered. A
 * string is taken as a block's text as it is. CRLF and lone CR both become LF.
 */
export function approvalHash(block: RecipeBlock | string): string {
  const text = typeof block === "string" ? block : block.text;
  return sha256Hex(normalizeEol(text));
}

/** Lowercase hex SHA-256 of a string's UTF-8 bytes. Pure, with no platform dependency. */
export function sha256Hex(text: string): string {
  return sha256Bytes(utf8Bytes(text));
}

/** What a run of this recipe may do (spec 9.3). */
export function runPolicy(recipe: Recipe): RunPolicy {
  return policyOf(recipe);
}

/**
 * Whether a run may take `action` (spec 9.3). `documentPath` is the path of
 * the document that holds the recipe; `created` counts documents this run has
 * created so far. Moving, renaming, deleting and sharing are never allowed,
 * nor creating or changing a recipe block, nor contacting anyone `notify` does
 * not name. Under `changes: suggest`, a direct edit is refused.
 */
export function checkRunAction(
  policy: RunPolicy,
  documentPath: string,
  action: RunAction,
  created: number,
): RunDecision {
  return checkAction(policy, documentPath, action, created);
}

/** The line ending of the line before `offset`, or LF when there is none. */
function lineEndingBefore(doc: string, offset: number): string {
  if (doc.endsWith("\r\n", offset)) return "\r\n";
  if (doc.endsWith("\r", offset)) return "\r";
  return "\n";
}

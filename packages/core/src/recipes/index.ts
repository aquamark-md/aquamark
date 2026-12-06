// SPDX-License-Identifier: MIT
/**
 * Recipes (spec 9): a fenced block that declares what should be updated in a
 * document, and when. This module parses the declaration and answers what a
 * run may do. It runs nothing.
 */
import {
  NotImplementedError,
  type Recipe,
  type RecipeBlock,
  type RecipeErrorReason,
  type RecipeParse,
  type RunAction,
  type RunDecision,
  type RunPolicy,
} from "../types.js";

/** The info string of a recipe fence. */
export const RECIPE_INFO = "mica-recipe";

/** Most characters in a recipe's instructions (spec 9.1). */
export const MAX_INSTRUCTIONS = 4000;

/**
 * Every top-level fenced block whose info string is exactly `mica-recipe`,
 * read as CommonMark reads fences: backtick or tilde, up to three spaces of
 * indentation, spaces around the info string allowed, a longer fence holding a
 * shorter run, an unclosed block running to the end of the document.
 */
export function findRecipeBlocks(doc: string): RecipeBlock[] {
  void doc;
  throw new NotImplementedError("findRecipeBlocks");
}

/** The document's recipe: its first recipe block (spec 9.1), or null. Later blocks are plain code. */
export function findRecipe(doc: string): RecipeBlock | null {
  void doc;
  throw new NotImplementedError("findRecipe");
}

/** Parse a block's header and instructions under every rule of spec 9.1. */
export function parseRecipe(block: RecipeBlock): RecipeParse {
  void block;
  throw new NotImplementedError("parseRecipe");
}

/**
 * Parse a `by` value: one `HH:MM`; a list of up to 24 times at least an hour
 * apart (across midnight too); `hourly`; or `hourly HH:00-HH:00`. Times are
 * returned as `HH:MM`, sorted, without repeats.
 */
export function parseBy(value: string): { ok: true; times: string[] } | { ok: false; reason: RecipeErrorReason } {
  void value;
  throw new NotImplementedError("parseBy");
}

/**
 * For print and export (spec 9.4): remove every recipe block, each becoming
 * one blank line so the paragraphs around it never run together. Line endings
 * are kept as found.
 */
export function stripRecipes(doc: string): { text: string; removed: number } {
  void doc;
  throw new NotImplementedError("stripRecipes");
}

/**
 * The approval hash of spec 9.2: lowercase hex SHA-256 of the block's exact
 * text, from its opening fence line through its closing fence line, with line
 * endings normalized to LF.
 */
export function approvalHash(block: RecipeBlock | string): string {
  void block;
  throw new NotImplementedError("approvalHash");
}

/** Lowercase hex SHA-256 of a string's UTF-8 bytes. Pure, with no platform dependency. */
export function sha256Hex(text: string): string {
  void text;
  throw new NotImplementedError("sha256Hex");
}

/** What a run of this recipe may do (spec 9.3). */
export function runPolicy(recipe: Recipe): RunPolicy {
  void recipe;
  throw new NotImplementedError("runPolicy");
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
  void policy;
  void documentPath;
  void action;
  void created;
  throw new NotImplementedError("checkRunAction");
}

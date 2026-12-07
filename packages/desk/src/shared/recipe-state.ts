// SPDX-License-Identifier: MIT
/**
 * A document's recipe as the local server reports it, from the command's own
 * approval and run records. The browser sees only this shape.
 */
export type RecipeStatusName = "approved" | "not_approved" | "changed" | "invalid" | "none";

export interface RecipeStateData {
  info: {
    status: RecipeStatusName;
    /** 1-based line of the block's opening fence. */
    line: number | null;
    /** The approval hash of the block as it is on disk. */
    hash: string | null;
    reason: string | null;
  };
  /** When it is due, for a block that parses. */
  due: {
    due: boolean;
    for: string | null;
    next: string | null;
    lastRun: string | null;
    approved: string | null;
    reason: string | null;
  } | null;
  /** The latest run of this block, whatever its outcome. */
  last: {
    start: string;
    end: string;
    outcome: "done" | "nothing_to_change" | "skipped" | "failed";
    reason?: string;
    violation?: string;
  } | null;
}

/** What the local server offers for recipes. The hosted app has none: see the Recipes panel. */
export interface RecipeHost {
  state(path: string): Promise<RecipeStateData>;
  approve(path: string, name: string): Promise<RecipeStateData>;
}

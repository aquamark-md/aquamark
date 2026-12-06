// SPDX-License-Identifier: MIT
/**
 * What a run may do (spec 9.3), as a pure decision over paths.
 *
 * Decisions where the spec is silent:
 *
 * - Paths are relative to the tree root and use `/`. `.` segments, empty
 *   segments and a leading `/` are ignored; `..` is resolved, and a path that
 *   climbs above the root is outside every scope.
 * - Under `scope: doc` the run may only edit the document itself. Creating a
 *   document is outside that scope.
 * - Under `scope: folder` the run may edit or create documents in the
 *   document's folder or in a folder directly inside it. Deeper folders, the
 *   folder above and sibling folders are outside.
 * - `created` counts documents this run has already created, so a create is
 *   allowed while `created` is below the limit (3 for `folder`).
 * - Under `changes: suggest` an edit must be written as suggestion markers,
 *   and creating a document is refused too: a new document cannot be written
 *   as suggestions against text that exists.
 * - Moving, renaming, deleting and sharing are refused whatever the path.
 *   Creating or changing a recipe block is refused, the run's own block
 *   included, since any change voids its approval (spec 9.2).
 * - `notify` matches `me` and addresses case-insensitively.
 * - When several rules refuse an action, the first in this order is reported:
 *   forbidden action, recipe change, scope, suggest mode, create limit.
 */
import type { Recipe, RunAction, RunDecision, RunPolicy } from "../types.js";

/** Most documents a `scope: folder` run may create (spec 9.3). */
export const MAX_CREATED = 3;

/** What a run of this recipe may do (spec 9.3). */
export function runPolicy(recipe: Recipe): RunPolicy {
  return {
    scope: recipe.scope,
    changes: recipe.changes,
    maxCreated: recipe.scope === "folder" ? MAX_CREATED : 0,
    notify: [...recipe.notify],
  };
}

/** A path's segments under the tree root, or null when it climbs above the root. */
export function pathSegments(path: string): string[] | null {
  const out: string[] = [];
  for (const seg of path.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(seg);
  }
  return out;
}

function inScope(policy: RunPolicy, documentPath: string, path: string): boolean {
  const doc = pathSegments(documentPath);
  const target = pathSegments(path);
  if (!doc || !target || doc.length === 0 || target.length === 0) return false;
  if (policy.scope === "doc") return doc.join("/") === target.join("/");
  const folder = doc.slice(0, -1);
  const extra = target.length - doc.length;
  if (extra !== 0 && extra !== 1) return false;
  return folder.every((seg, i) => target[i] === seg);
}

const refuse = (reason: Extract<RunDecision, { allowed: false }>["reason"]): RunDecision => ({ allowed: false, reason });

/**
 * Whether a run may take `action` (spec 9.3). `documentPath` is the path of
 * the document that holds the recipe; `created` counts documents this run has
 * created so far.
 */
export function checkRunAction(policy: RunPolicy, documentPath: string, action: RunAction, created: number): RunDecision {
  switch (action.type) {
    case "move":
    case "rename":
    case "delete":
    case "share":
      return refuse("forbidden_action");
    case "change_recipe":
      return refuse("recipe_change");
    case "notify": {
      const to = action.to.trim().toLowerCase();
      return policy.notify.some((n) => n.toLowerCase() === to) ? { allowed: true } : refuse("notify_not_named");
    }
    case "edit":
      if (!inScope(policy, documentPath, action.path)) return refuse("outside_scope");
      if (policy.changes === "suggest" && !action.asSuggestion) return refuse("direct_edit_in_suggest_mode");
      return { allowed: true };
    case "create":
      if (policy.scope === "doc" || !inScope(policy, documentPath, action.path)) return refuse("outside_scope");
      if (policy.changes === "suggest") return refuse("direct_edit_in_suggest_mode");
      if (created >= policy.maxCreated) return refuse("create_limit");
      return { allowed: true };
    default:
      return refuse("forbidden_action");
  }
}

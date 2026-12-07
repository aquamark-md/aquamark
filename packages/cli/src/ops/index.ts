// SPDX-License-Identifier: MIT
/**
 * The operations behind the `aquamark` command, as a library:
 * `@aquamark/cli/ops`. The command line and the MCP server both call these.
 *
 * Every operation is an async function taking a `Workspace` (the tree root
 * and its storage) and plain options, and returning a plain result object
 * that serializes to JSON as the command's `--json` output. Paths are
 * relative to the tree root, POSIX style.
 *
 * Failures are thrown as `AquaMarkError` with a stable `code`. A
 * `UsageError` (a subclass) means the call itself was wrong, such as a
 * missing actor; every other code is a refusal or a problem with the files.
 * Messages name files, counts and error classes, never document text,
 * comment bodies or names.
 *
 * Every write takes an `actor` (`{name, via?}`) and refuses without a name.
 * Writes re-read the document just before writing it and refuse with
 * `stale_document` if it changed (spec 8.5), and append thread lines with
 * read-back (spec 8.2). Conflict copies of `comments.jsonl` (spec 8.3) are
 * read as one merged file, and a write first appends their missing lines.
 *
 * This surface is stable within 0.x minor versions of the package: functions
 * and result fields may be added, not renamed or removed.
 */
export {
  UsageError,
  MAX_ACTOR_LENGTH,
  isUnsupportedDocument,
  openWorkspace,
  toActor,
  type ActorInput,
  type Workspace,
  type WorkspaceOptions,
} from "./workspace.js";
export {
  acceptSuggestion,
  addComment,
  addSuggestion,
  claimComment,
  listComments,
  rejectSuggestion,
  releaseClaim,
  reopenThread,
  replyComment,
  resolveThread,
  type AddCommentOptions,
  type AddSuggestionOptions,
  type ClaimOptions,
  type ClaimResult,
  type ClaimSummary,
  type CommentSummary,
  type ListCommentsOptions,
  type ListResult,
  type ReleaseOptions,
  type ReleaseResult,
  type ReplyOptions,
  type ThreadOptions,
  type ThreadSummary,
  type WriteResult,
} from "./review.js";
export { check, type CheckResult, type CheckWarning, type Problem, type ProblemCode, type WarningCode } from "./check.js";
export { repair, type RepairOptions, type RepairResult } from "./repair.js";
export {
  APPROVALS_FILE,
  CONFIG_DIR_VARIABLE,
  approveRecipe,
  configDir,
  listRecipes,
  readApprovals,
  recipeStatus,
  type ApprovalRecord,
  type ApproveResult,
  type ConfigEnv,
  type RecipeInfo,
  type RecipeStatus,
  type ScheduleSummary,
} from "./recipes.js";
export {
  DEFAULT_TIMEOUT,
  LOCKS_FOLDER,
  LOCK_GRACE,
  MAX_TIMEOUT,
  RUNS_FILE,
  VARIABLE_PREFIX,
  approvedAt,
  dueRecipes,
  lastRunOf,
  parseTimeout,
  preamble,
  readRuns,
  runRecipes,
  type DueInfo,
  type DueResult,
  type FailureClass,
  type RunEntry,
  type RunOptions,
  type RunOutcome,
  type RunRecord,
  type RunResult,
  type SkipReason,
} from "./runner.js";
export {
  CRITICMARKUP_NAMES,
  convertFromCritic,
  convertToCritic,
  fromCritic,
  parseCritic,
  toCritic,
  type CriticConstruct,
  type CriticLosses,
  type CriticThread,
  type FromCriticResult,
  type ToCriticResult,
  type ToCriticText,
} from "./convert.js";
export { findQuote } from "./text.js";
export { walkPaths, type Walk, type WalkOptions } from "./walk.js";
export { PACKAGE_VERSION, PROGRAM_NAME } from "../meta.generated.js";

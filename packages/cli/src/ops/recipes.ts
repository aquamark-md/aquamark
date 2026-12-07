// SPDX-License-Identifier: MIT
/**
 * Recipes (spec 9): list them, report their approval status, and record a
 * person's approval.
 *
 * Approvals live outside the tree (spec 9.2), in `approvals.jsonl` in the
 * user's config directory (see `configDir`). Each line is one approval:
 *
 * ```json
 * {"root": "/abs/tree", "document": "ops/Standup.md", "hash": "<sha-256 hex>", "actor": {"name": "..."}, "ts": "2026-12-01T09:00:00.000Z"}
 * ```
 *
 * A recipe is approved when a line names its tree root, its document and the
 * approval hash of its current text. The file is only ever appended to.
 */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { AquaMarkError, recipes, type Actor, type Recipe, type RecipeErrorReason } from "@aquamark/core";
import { PROGRAM_NAME } from "../meta.generated.js";
import { lineOf } from "./text.js";
import { walkPaths } from "./walk.js";
import { nowOf, readDocument, toActor, treePath, type ActorInput, type Workspace } from "./workspace.js";

/** The approval status of a document's recipe. */
export type RecipeStatus = "approved" | "not_approved" | "changed" | "invalid" | "none";

/** A recipe's schedule, for listing. */
export interface ScheduleSummary {
  /** `day`, `weekday`, the days such as `mon wed`, or `month-day N`. */
  every: string;
  /** Run times as `HH:MM`. */
  by: string[];
  timezone: string | null;
  scope: "doc" | "folder";
  changes: "edit" | "suggest";
  /** How many people the run may notify. Addresses are not listed. */
  notify: number;
}

/** A document's recipe and its status. */
export interface RecipeInfo {
  /** The document, relative to the root. */
  doc: string;
  status: RecipeStatus;
  /** 1-based line of the recipe's opening fence, or null when there is none. */
  line: number | null;
  /** The approval hash of the block's current text, or null when there is no block. */
  hash: string | null;
  /** Why the block does not parse, for `invalid`. */
  reason: RecipeErrorReason | null;
  /** The schedule, when the block parses. */
  schedule: ScheduleSummary | null;
  /** One line describing the schedule, when the block parses. */
  summary: string | null;
}

/** One line of `approvals.jsonl`. */
export interface ApprovalRecord {
  /** The tree root's absolute real path. */
  root: string;
  /** The document, relative to the root. */
  document: string;
  /** The approval hash of spec 9.2. */
  hash: string;
  actor: Actor;
  ts: string;
}

/** The environment `configDir` reads. */
export interface ConfigEnv {
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  home?: string;
}

/** The environment variable that overrides the config directory: the program name, upper-cased, then `_CONFIG_DIR`. */
export const CONFIG_DIR_VARIABLE = `${PROGRAM_NAME.toUpperCase()}_CONFIG_DIR`;

/** The approvals file's name inside the config directory. */
export const APPROVALS_FILE = "approvals.jsonl";

/**
 * The user's config directory for this program:
 *
 * 1. `$AQUAMARK_CONFIG_DIR` when set and not empty;
 * 2. `$XDG_CONFIG_HOME/aquamark` when that is set;
 * 3. on Windows, `%APPDATA%\aquamark`;
 * 4. otherwise `~/.config/aquamark`.
 *
 * The folder name is the program name, from the repository's NAME file.
 */
export function configDir(options: ConfigEnv = {}): string {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const own = env[CONFIG_DIR_VARIABLE];
  if (own) return path.resolve(own);
  const xdg = env.XDG_CONFIG_HOME;
  if (xdg) return path.join(xdg, PROGRAM_NAME);
  if (platform === "win32" && env.APPDATA) return path.join(env.APPDATA, PROGRAM_NAME);
  return path.join(options.home ?? os.homedir(), ".config", PROGRAM_NAME);
}

/** The approvals file of a workspace. */
export function approvalsPath(ws: Workspace): string {
  return path.join(ws.configDir ?? configDir(), APPROVALS_FILE);
}

/** The real path of `p`, or of its nearest existing ancestor joined with the rest. */
export async function realish(p: string): Promise<string> {
  const abs = path.resolve(p);
  const rest: string[] = [];
  let probe = abs;
  for (;;) {
    try {
      return path.join(await fs.realpath(probe), ...rest.reverse());
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return abs;
      rest.push(path.basename(probe));
      probe = parent;
    }
  }
}

export function isInside(root: string, p: string): boolean {
  const rel = path.relative(root, p);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function isRecord(v: unknown): v is ApprovalRecord {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return typeof o.root === "string" && typeof o.document === "string" && typeof o.hash === "string";
}

/** Every well-formed approval record. Malformed lines are skipped. */
export async function readApprovals(ws: Workspace): Promise<ApprovalRecord[]> {
  let text: string;
  try {
    text = await fs.readFile(approvalsPath(ws), "utf8");
  } catch {
    return [];
  }
  const out: ApprovalRecord[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") continue;
    try {
      const v: unknown = JSON.parse(line);
      if (isRecord(v)) out.push(v);
    } catch {
      // A malformed line is skipped and never echoed.
    }
  }
  return out;
}

function everyText(r: Recipe): string {
  switch (r.every.kind) {
    case "day":
      return "day";
    case "weekday":
      return "weekday";
    case "days":
      return r.every.days.join(" ");
    case "month-day":
      return `month-day ${r.every.day}`;
  }
}

function summaryOf(s: ScheduleSummary): string {
  const by = s.by.length === 24 ? "hourly" : s.by.join(", ");
  const zone = s.timezone ? ` ${s.timezone}` : "";
  const notify = s.notify > 0 ? `, notify ${s.notify}` : "";
  return `every ${s.every} by ${by}${zone}, scope ${s.scope}, changes ${s.changes}${notify}`;
}

/** A document's recipe and its status, from its text and the approvals. */
export function inspect(doc: string, text: string, approvals: ApprovalRecord[], root: string): RecipeInfo {
  const block = recipes.findRecipe(text);
  if (!block) return { doc, status: "none", line: null, hash: null, reason: null, schedule: null, summary: null };
  const line = lineOf(text, block.start);
  const hash = recipes.approvalHash(block);
  const parsed = recipes.parseRecipe(block);
  if (!parsed.ok) return { doc, status: "invalid", line, hash, reason: parsed.reason, schedule: null, summary: null };
  const r = parsed.recipe;
  const schedule: ScheduleSummary = {
    every: everyText(r),
    by: r.times,
    timezone: r.timezone,
    scope: r.scope,
    changes: r.changes,
    notify: r.notify.length,
  };
  const mine = approvals.filter((a) => a.root === root && a.document === doc);
  const status: RecipeStatus = mine.some((a) => a.hash === hash) ? "approved" : mine.length > 0 ? "changed" : "not_approved";
  return { doc, status, line, hash, reason: null, schedule, summary: summaryOf(schedule) };
}

/**
 * The recipe in one document and its status: `approved` when an approval
 * matches the block's current text, `changed` when the document has
 * approvals but none for this text, `not_approved`, `invalid` when the block
 * does not parse (spec 9.1), or `none`.
 */
export async function recipeStatus(ws: Workspace, options: { doc: string }): Promise<RecipeInfo> {
  const doc = treePath(options.doc);
  const text = await readDocument(ws, doc);
  return inspect(doc, text, await readApprovals(ws), ws.root);
}

/** The recipes in documents under the given files and folders, with their status. Documents without one are left out. */
export async function listRecipes(ws: Workspace, options: { paths: string[] }): Promise<{ recipes: RecipeInfo[] }> {
  const walk = await walkPaths(ws, options.paths);
  const approvals = await readApprovals(ws);
  const out: RecipeInfo[] = [];
  for (const doc of walk.docs) {
    const info = inspect(doc, await readDocument(ws, doc), approvals, ws.root);
    if (info.status !== "none") out.push(info);
  }
  return { recipes: out };
}

/** The result of `approveRecipe`. */
export interface ApproveResult extends RecipeInfo {
  /** The approvals file the record was appended to. */
  file: string;
}

/**
 * Record a person's approval of a document's recipe (spec 9.2): the approval
 * hash of the block's exact text, appended to the approvals file in the
 * user's config directory, never inside the tree.
 *
 * Approval is a person's own act, so an actor with `via` (an agent writing
 * for someone) is refused with `agent_approval`. Also refuses `no_recipe`,
 * `recipe_invalid`, and `config_in_tree` when the config directory lies
 * inside the tree.
 */
export async function approveRecipe(ws: Workspace, options: { doc: string; actor: ActorInput }): Promise<ApproveResult> {
  const actor = toActor(options.actor);
  if (actor.via !== undefined) throw new AquaMarkError("agent_approval", "a recipe is approved by a person, not by an agent");
  const doc = treePath(options.doc);
  const text = await readDocument(ws, doc);
  const info = inspect(doc, text, await readApprovals(ws), ws.root);
  if (info.status === "none") throw new AquaMarkError("no_recipe", `${doc} has no recipe block`);
  if (info.status === "invalid") throw new AquaMarkError("recipe_invalid", `the recipe in ${doc} does not parse (${info.reason})`);
  const file = approvalsPath(ws);
  const dir = await realish(path.dirname(file));
  if (isInside(ws.root, dir)) throw new AquaMarkError("config_in_tree", "the config directory is inside the tree; approvals must live outside it");
  const record: ApprovalRecord = { root: ws.root, document: doc, hash: info.hash as string, actor, ts: nowOf(ws).toISOString() };
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, JSON.stringify(record) + "\n", "utf8");
  const check = await readApprovals(ws);
  if (!check.some((a) => a.root === record.root && a.document === doc && a.hash === record.hash && a.ts === record.ts)) {
    throw new AquaMarkError("not_confirmed", "the approval could not be confirmed");
  }
  return { ...info, status: "approved", file };
}

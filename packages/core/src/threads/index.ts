// SPDX-License-Identifier: MIT
/**
 * Threads and the sidecar (spec 6, 7, 8).
 *
 * A document's threads live in `comments.jsonl` inside its sidecar folder,
 * `<folder>/.mica/<key>/`. The file is append-only JSON Lines. Folding reads it
 * in file order and yields the current state of every thread.
 *
 * Parsing and folding are pure. Sidecar lookup and appending go through a
 * `FileStore`, so the same code runs against a disk, memory or a host.
 *
 * Nothing here logs, and no error message carries a line's text, a body or a
 * name (spec 12.6): messages name files, counts and error classes only.
 */
import {
  AquaMarkError,
  SPEC_VERSION,
  type Actor,
  type AnchorLine,
  type AppendResult,
  type ClaimLine,
  type DetachedLine,
  type FileStore,
  type FoldResult,
  type FoldedComment,
  type FoldedThread,
  type KnownLineKind,
  type LineError,
  type LineIssue,
  type Manifest,
  type ParsedLine,
  type ReleaseLine,
  type SidecarLookup,
  type SidecarRef,
  type SuggestionKind,
  type ThreadLine,
  type ThreadShape,
} from "../types.js";
import { scan, TOKEN_ALPHABET, TOKEN_PATTERN } from "../markers/index.js";

/**
 * Bounds of spec 7.5. Characters are counted as Unicode code points, so a
 * character outside the Basic Multilingual Plane counts once, not twice.
 */
export const LIMITS = {
  /** Characters in a `body`. */
  body: 4000,
  /** Characters in a `quote`. */
  quote: 1000,
  /** Characters in a `heading`. */
  heading: 512,
  /** Bytes in `comments.jsonl`; a reader checks the size before reading. */
  fileBytes: 2 * 1024 * 1024,
} as const;

/** Bytes a `manifest.json` may hold before a reader ignores it. Not set by the spec; manifests are tiny. */
export const MANIFEST_MAX_BYTES = 64 * 1024;

/** The sidecar folder's name, beside the document. */
export const SIDECAR_DIR = ".mica";

/** A sidecar key: `[A-Za-z0-9._-]{1,128}` (spec 6.1). `.` and `..` are never keys. */
export const KEY_PATTERN = /^[A-Za-z0-9._-]{1,128}$/;

/** Length of a minted line id or sidecar key: above the minimum of 10 in spec 7.1. */
const MINTED_LENGTH = 12;

/** A line id: at least 10 characters of the token alphabet (spec 7.1). */
const ID_PATTERN = /^[A-Za-z0-9_-]{10,}$/;

const KNOWN_KINDS: ReadonlySet<string> = new Set<KnownLineKind>([
  "comment",
  "edit",
  "delete",
  "anchor",
  "detached",
  "resolve",
  "reopen",
  "accept",
  "reject",
  "claim",
  "release",
]);

const THREAD_SHAPES: readonly ThreadShape[] = ["comment", "point", "insert", "delete", "replace"];
const SUGGESTION_KINDS: readonly SuggestionKind[] = ["insert", "delete", "replace"];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function has(obj: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key) && obj[key] !== undefined;
}

/** Unicode code points in `s`. A lone surrogate counts as one. */
export function codePointLength(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) i++;
    }
    n++;
  }
  return n;
}

/** Bytes `s` takes in UTF-8. A lone surrogate counts as the three bytes of U+FFFD. */
export function utf8Length(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        n += 4;
        i++;
      } else n += 3;
    } else n += 3;
  }
  return n;
}

function mint(length: number, random?: (n: number) => Uint8Array): string {
  const bytes = random ? random(length) : globalThis.crypto.getRandomValues(new Uint8Array(length));
  let out = "";
  // The alphabet has exactly 64 characters, so the low six bits are uniform.
  for (let i = 0; i < length; i++) out += TOKEN_ALPHABET[(bytes[i] ?? 0) & 63];
  return out;
}

/** Split text into physical lines: a final newline ends the last line, it does not start an empty one. */
function physicalLines(text: string): string[] {
  if (text === "") return [];
  const parts = text.split("\n");
  if (parts[parts.length - 1] === "") parts.pop();
  return parts;
}

/** Compare by code unit, the order of `Array.prototype.sort` without a comparator. */
function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------
// Times
// ---------------------------------------------------------------------------

/** An instant named by an RFC 3339 UTC time: whole seconds since the epoch and the fraction's digits. */
export interface Instant {
  seconds: number;
  fraction: string;
}

const TS_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?Z$/;
const MS_IN_400_YEARS = 146097 * 86400000;

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

/**
 * Parse `YYYY-MM-DDTHH:MM:SS[.frac]Z` (spec 7.1), checking that the date exists
 * and the time is in range (a leap second, `:60`, is allowed). Null otherwise.
 */
export function parseTimestamp(ts: string): Instant | null {
  const m = TS_PATTERN.exec(ts);
  if (!m) return null;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4], m[5], m[6]].map(Number) as [number, number, number, number, number, number];
  if (mo < 1 || mo > 12 || h > 23 || mi > 59 || s > 60) return null;
  const monthDays = [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1] ?? 0;
  if (d < 1 || d > monthDays) return null;
  // Date.UTC maps years 0 to 99 to the 1900s; shift by a 400-year cycle, which has a whole number of days.
  const ms = y < 100 ? Date.UTC(y + 400, mo - 1, d, h, mi, s) - MS_IN_400_YEARS : Date.UTC(y, mo - 1, d, h, mi, s);
  return { seconds: ms / 1000, fraction: (m[7] ?? "").replace(/0+$/, "") };
}

function compareInstants(a: Instant, b: Instant): number {
  if (a.seconds !== b.seconds) return a.seconds < b.seconds ? -1 : 1;
  const len = Math.max(a.fraction.length, b.fraction.length);
  return compareCodeUnits(a.fraction.padEnd(len, "0"), b.fraction.padEnd(len, "0"));
}

// ---------------------------------------------------------------------------
// Line rules (spec 7.1, 7.2, 7.5, 8.4)
// ---------------------------------------------------------------------------

interface KeyRule {
  key: string;
  type: "string" | "number" | "strings";
  required: boolean;
  /** Allowed values; outside them a reader skips the line and a Writer reports `bad_format`. */
  values?: readonly string[];
  /** Most code points, per string. */
  bound?: number;
  /** A Writer's further check of a well-typed value. */
  format?: (value: unknown) => boolean;
}

const isWhole = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v);

/** Bounds of a claim's `ttl_s`, and the value a Writer uses when given none (spec 8.4). */
export const CLAIM_TTL = { min: 1, max: 86400, default: 1800 } as const;

/** A claim's `ttl_s` is a whole number of seconds from 1 to 86400 (spec 8.4). */
const validTtl = (v: unknown): v is number => isWhole(v) && v >= CLAIM_TTL.min && v <= CLAIM_TTL.max;

const KIND_RULES: Record<KnownLineKind, readonly KeyRule[]> = {
  comment: [{ key: "body", type: "string", required: true, bound: LIMITS.body }],
  edit: [
    { key: "of", type: "string", required: true },
    { key: "body", type: "string", required: true, bound: LIMITS.body },
  ],
  delete: [{ key: "of", type: "string", required: true }],
  anchor: [
    { key: "quote", type: "string", required: true, bound: LIMITS.quote },
    { key: "heading", type: "string", required: true, bound: LIMITS.heading },
    { key: "shape", type: "string", required: true, values: THREAD_SHAPES },
  ],
  detached: [
    { key: "quote", type: "string", required: true, bound: LIMITS.quote },
    { key: "heading", type: "string", required: true, bound: LIMITS.heading },
    { key: "heading_level", type: "number", required: false, format: (v) => isWhole(v) && v >= 1 && v <= 6 },
    { key: "heading_occurrence", type: "number", required: false, format: (v) => isWhole(v) && v >= 0 },
    { key: "heading_ancestors", type: "strings", required: false, bound: LIMITS.heading },
  ],
  resolve: [],
  reopen: [],
  accept: [{ key: "shape", type: "string", required: true, values: SUGGESTION_KINDS }],
  reject: [{ key: "shape", type: "string", required: true, values: SUGGESTION_KINDS }],
  claim: [
    { key: "of", type: "string", required: true },
    { key: "ttl_s", type: "number", required: true, format: (v) => validTtl(v) },
  ],
  release: [{ key: "of", type: "string", required: true }],
};

function typeOk(rule: KeyRule, value: unknown): boolean {
  if (rule.type === "string") return typeof value === "string";
  if (rule.type === "number") return typeof value === "number" && Number.isFinite(value);
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

function overBound(rule: KeyRule, value: unknown): boolean {
  const bound = rule.bound;
  if (bound === undefined) return false;
  const strings = Array.isArray(value) ? (value as string[]) : [value as string];
  return strings.some((s) => codePointLength(s) > bound);
}

function kindRules(kind: unknown): readonly KeyRule[] {
  return typeof kind === "string" && KNOWN_KINDS.has(kind) ? KIND_RULES[kind as KnownLineKind] : [];
}

/** The reader's check of one parsed object (see conformance/cases/threads/README.md). */
function readerError(o: Record<string, unknown>): LineError | null {
  for (const key of ["id", "thread", "kind", "ts"]) {
    if (!has(o, key)) return "missing_key";
    if (typeof o[key] !== "string") return "bad_key_type";
  }
  if (!has(o, "actor")) return "missing_key";
  const actor = o.actor;
  if (!isPlainObject(actor)) return "bad_key_type";
  if (!has(actor, "name")) return "missing_key";
  if (typeof actor.name !== "string") return "bad_key_type";
  for (const key of ["via", "id"]) if (has(actor, key) && typeof actor[key] !== "string") return "bad_key_type";
  for (const rule of kindRules(o.kind)) {
    if (!has(o, rule.key)) {
      if (rule.required) return "missing_key";
      continue;
    }
    const value = o[rule.key];
    if (!typeOk(rule, value)) return "bad_key_type";
    if (rule.values && !rule.values.includes(value as string)) return "bad_key_type";
    if (overBound(rule, value)) return "too_long";
  }
  return null;
}

/**
 * Split `comments.jsonl` into physical lines and parse each one. A line that
 * is not valid JSON, not an object, or lacks a base key of spec 7.1 is
 * reported as not ok and never fatal (spec 7.4). A final line without a
 * newline is still read.
 *
 * A line of a known kind is also not ok when a key of spec 7.2 is missing or
 * has the wrong type, or a value is over a bound of 7.5. The format of `id`,
 * `thread` and `ts` is a Writer's check (`validateLine`), not a reader's.
 */
export function parseLines(text: string): ParsedLine[] {
  return physicalLines(text).map((raw, index): ParsedLine => {
    let value: unknown;
    try {
      value = JSON.parse(raw);
    } catch {
      return { ok: false, index, error: "invalid_json", raw };
    }
    if (!isPlainObject(value)) return { ok: false, index, error: "not_object", raw };
    const error = readerError(value);
    if (error) return { ok: false, index, error, raw };
    return { ok: true, index, line: value as ThreadLine, raw };
  });
}

/**
 * Fold lines in file order (spec 7.2): comments with later edits and
 * deletes applied, open or resolved by the last `resolve` or `reopen`,
 * decided by the first `accept` or `reject`, the last `anchor` and `detached`
 * winning, claims collected. Unknown kinds and keys are ignored.
 *
 * An `edit` or `delete` applies only to an earlier, undeleted `comment` line
 * of the same thread, whoever wrote it (names are claims). A line reusing an
 * id an earlier well-formed line has is skipped, like a malformed one.
 */
export function fold(text: string): FoldResult {
  const threads = new Map<string, FoldedThread>();
  const comments = new Map<string, { thread: string; comment: FoldedComment }>();
  const ids = new Set<string>();
  let skipped = 0;
  let unknown = 0;
  const threadFor = (token: string): FoldedThread => {
    let t = threads.get(token);
    if (!t) {
      t = { token, comments: [], status: "open", decision: null, anchor: null, detached: null, claims: [], releases: [] };
      threads.set(token, t);
    }
    return t;
  };
  for (const parsed of parseLines(text)) {
    if (!parsed.ok) {
      skipped++;
      continue;
    }
    const line = parsed.line;
    if (ids.has(line.id)) {
      skipped++;
      continue;
    }
    ids.add(line.id);
    if (!KNOWN_KINDS.has(line.kind)) {
      unknown++;
      continue;
    }
    const t = threadFor(line.thread);
    const target = typeof line.of === "string" ? comments.get(line.of) : undefined;
    const applies = target !== undefined && target.thread === line.thread;
    switch (line.kind as KnownLineKind) {
      case "comment": {
        const comment: FoldedComment = { id: line.id, actor: line.actor, ts: line.ts, body: line.body as string, editedTs: null };
        t.comments.push(comment);
        comments.set(line.id, { thread: line.thread, comment });
        break;
      }
      case "edit":
        if (applies) {
          target.comment.body = line.body as string;
          target.comment.editedTs = line.ts;
        }
        break;
      case "delete":
        if (applies) {
          t.comments = t.comments.filter((c) => c !== target.comment);
          comments.delete(line.of as string);
        }
        break;
      case "anchor":
        t.anchor = line as AnchorLine;
        break;
      case "detached":
        t.detached = line as DetachedLine;
        break;
      case "resolve":
        t.status = "resolved";
        break;
      case "reopen":
        t.status = "open";
        break;
      case "accept":
      case "reject":
        t.decision ??= { kind: line.kind as "accept" | "reject", shape: line.shape as SuggestionKind, ts: line.ts, actor: line.actor };
        break;
      case "claim":
        t.claims.push(line as ClaimLine);
        break;
      case "release":
        t.releases.push(line as ReleaseLine);
        break;
    }
  }
  return { threads: [...threads.values()], skipped, unknown };
}

/**
 * Check one line against spec 7.1 and the bounds of 7.5. An empty list means it is valid.
 * Issues are sorted by key, then problem; there is at most one per key. Actor
 * keys are reported as `actor.name`, `actor.via` and `actor.id`.
 */
export function validateLine(line: ThreadLine): LineIssue[] {
  const o = line as unknown as Record<string, unknown>;
  const issues: LineIssue[] = [];
  const add = (key: string, problem: LineIssue["problem"]): void => {
    issues.push({ key, problem });
  };
  const base: [string, (v: string) => boolean][] = [
    ["id", (v) => ID_PATTERN.test(v)],
    ["thread", (v) => TOKEN_PATTERN.test(v)],
    ["kind", (v) => v !== ""],
    ["ts", (v) => parseTimestamp(v) !== null],
  ];
  for (const [key, ok] of base) {
    if (!has(o, key)) add(key, "missing");
    else if (typeof o[key] !== "string") add(key, "bad_type");
    else if (!ok(o[key] as string)) add(key, "bad_format");
  }
  if (!has(o, "actor")) add("actor", "missing");
  else if (!isPlainObject(o.actor)) add("actor", "bad_type");
  else {
    const actor = o.actor;
    if (!has(actor, "name")) add("actor.name", "missing");
    else if (typeof actor.name !== "string") add("actor.name", "bad_type");
    else if (actor.name === "") add("actor.name", "bad_format");
    for (const key of ["via", "id"]) if (has(actor, key) && typeof actor[key] !== "string") add(`actor.${key}`, "bad_type");
  }
  for (const rule of kindRules(o.kind)) {
    if (!has(o, rule.key)) {
      if (rule.required) add(rule.key, "missing");
      continue;
    }
    const value = o[rule.key];
    if (!typeOk(rule, value)) add(rule.key, "bad_type");
    else if ((rule.values && !rule.values.includes(value as string)) || (rule.format && !rule.format(value))) add(rule.key, "bad_format");
    else if (overBound(rule, value)) add(rule.key, "too_long");
  }
  return issues.sort((a, b) => compareCodeUnits(a.key, b.key) || compareCodeUnits(a.problem, b.problem));
}

/** The fields a caller supplies for a new line; `id` and `ts` are filled in. */
export type NewLine = Omit<ThreadLine, "id" | "ts"> & { id?: string; ts?: string };

/**
 * Complete a new line: mint an `id` of at least 10 random token characters
 * unless given, and stamp `ts` as RFC 3339 UTC ending in `Z` from `now`.
 * The keys of spec 7.1 come first; every other key follows in the order given.
 */
export function createLine(fields: NewLine, now?: Date, random?: (n: number) => Uint8Array): ThreadLine {
  const { id, ts, thread, kind, actor, ...rest } = fields as NewLine & Record<string, unknown>;
  return {
    id: id ?? mint(MINTED_LENGTH, random),
    thread,
    kind,
    ts: ts ?? (now ?? new Date()).toISOString(),
    actor,
    ...rest,
  } as ThreadLine;
}

/** Serialize a line as one JSON object followed by `\n`. Unknown keys are kept. */
export function serializeLine(line: ThreadLine): string {
  // JSON escapes every line break inside strings, so the result is one physical line.
  return JSON.stringify(line) + "\n";
}

/** True when `token` has a marker pair in `doc`: the thread is anchored (spec 7.2). */
export function isAnchored(doc: string, token: string): boolean {
  return scan(doc).tokens.includes(token);
}

/** The id and instant of a line that takes part in merge ordering, or null. */
function mergeKey(raw: string): { id: string; at: Instant } | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(value) || typeof value.id !== "string" || value.id === "" || typeof value.ts !== "string") return null;
  const at = parseTimestamp(value.ts);
  return at ? { id: value.id, at } : null;
}

/**
 * Merge two conflict copies of `comments.jsonl` (spec 8.3): the union of their
 * lines by `id`, ordered by `ts`, ties broken by `id`. Lines are kept byte for
 * byte. Malformed lines from either copy are kept once each, after the rest.
 *
 * A line is ordered when it is a JSON object with a string `id` and a valid
 * `ts`; when both copies hold an id, the line from `a` is kept. Times compare
 * by the instant they name; ids by code unit. Blank lines are dropped.
 */
export function mergeCopies(a: string, b: string): string {
  const ordered = new Map<string, { raw: string; at: Instant }>();
  const rest: string[] = [];
  const restSeen = new Set<string>();
  for (const raw of [...physicalLines(a), ...physicalLines(b)]) {
    if (raw.trim() === "") continue;
    const key = mergeKey(raw);
    if (key) {
      if (!ordered.has(key.id)) ordered.set(key.id, { raw, at: key.at });
    } else if (!restSeen.has(raw)) {
      restSeen.add(raw);
      rest.push(raw);
    }
  }
  const sorted = [...ordered.entries()].sort(([ia, la], [ib, lb]) => compareInstants(la.at, lb.at) || compareCodeUnits(ia, ib));
  return [...sorted.map(([, l]) => l.raw), ...rest].map((l) => l + "\n").join("");
}

// ---------------------------------------------------------------------------
// Claims (spec 8.4, experimental)
// ---------------------------------------------------------------------------

/** Two actors are the same when `name` and `via` are equal; an absent `via` equals only an absent `via`. */
function sameActor(a: Actor, b: Actor): boolean {
  return a.name === b.name && (a.via ?? null) === (b.via ?? null);
}

/** A person writes without `via`; an agent writes with it. */
function isAgent(a: Actor): boolean {
  return typeof a.via === "string";
}

/** The instant of a `Date`, at millisecond precision. */
function instantOfDate(d: Date): Instant {
  const ms = d.getTime();
  const seconds = Math.floor(ms / 1000);
  return { seconds, fraction: String(ms - seconds * 1000).padStart(3, "0").replace(/0+$/, "") };
}

/** An instant as `YYYY-MM-DDTHH:MM:SS[.fraction]Z`, the fraction without trailing zeros. */
function formatInstant(i: Instant): string {
  const whole = new Date(i.seconds * 1000).toISOString().slice(0, 19);
  return `${whole}${i.fraction === "" ? "" : `.${i.fraction}`}Z`;
}

/**
 * When a claim starts and ends (spec 8.4), or null for a claim that is never
 * live: one whose `ttl_s` is out of range or whose `ts` is not a valid time.
 * The end is the earliest of `ts` plus `ttl_s`, a release of the claim by its
 * own actor, and a comment of the thread by its own actor that comes after
 * the claim by `ts`, then `id`.
 */
function claimSpan(thread: FoldedThread, claim: ClaimLine): { start: Instant; end: Instant } | null {
  const start = parseTimestamp(claim.ts);
  if (!start || !validTtl(claim.ttl_s)) return null;
  let end: Instant = { seconds: start.seconds + claim.ttl_s, fraction: start.fraction };
  const earlier = (ts: string): void => {
    const at = parseTimestamp(ts);
    if (at && compareInstants(at, end) < 0) end = at;
  };
  for (const r of thread.releases) if (r.of === claim.id && sameActor(r.actor, claim.actor)) earlier(r.ts);
  for (const c of thread.comments) {
    if (!sameActor(c.actor, claim.actor)) continue;
    const at = parseTimestamp(c.ts);
    if (at && (compareInstants(at, start) || compareCodeUnits(c.id, claim.id)) > 0) earlier(c.ts);
  }
  return { start, end };
}

/** A comment's holder (spec 8.4): the live claim that holds it, and when that claim ends. */
export interface ClaimHolder {
  claim: ClaimLine;
  /** When the claim ends, as `YYYY-MM-DDTHH:MM:SS[.fraction]Z`. */
  until: string;
}

/**
 * When `claim`, a claim line of `thread`, ends: the earliest of its `ts` plus
 * `ttl_s`, a release by its own actor, and a later comment of the thread by
 * its own actor. Null for a claim that is never live (spec 8.4).
 */
export function claimEnd(thread: FoldedThread, claim: ClaimLine): string | null {
  const span = claimSpan(thread, claim);
  return span && formatInstant(span.end);
}

/** Whether `claim`, a claim line of `thread`, is live at `now`: from its `ts` until its end (spec 8.4). */
export function isClaimLive(thread: FoldedThread, claim: ClaimLine, now: Date): boolean {
  const span = claimSpan(thread, claim);
  if (!span) return false;
  const at = instantOfDate(now);
  return compareInstants(span.start, at) <= 0 && compareInstants(at, span.end) < 0;
}

/**
 * The holder of comment `commentId` at `now` (spec 8.4): among the thread's
 * live claims on it, the earliest by `ts`, ties broken by `id`, the order of
 * conflict-copy merging (8.3). Null when no claim on it is live.
 */
export function claimHolder(thread: FoldedThread, commentId: string, now: Date): ClaimHolder | null {
  const at = instantOfDate(now);
  let best: { claim: ClaimLine; start: Instant; end: Instant } | null = null;
  for (const claim of thread.claims) {
    if (claim.of !== commentId) continue;
    const span = claimSpan(thread, claim);
    if (!span || compareInstants(span.start, at) > 0 || compareInstants(at, span.end) >= 0) continue;
    if (!best || (compareInstants(span.start, best.start) || compareCodeUnits(claim.id, best.claim.id)) < 0) best = { claim, ...span };
  }
  return best && { claim: best.claim, until: formatInstant(best.end) };
}

/** The claim that holds comment `commentId` at `now`, or null (spec 8.4). See `claimHolder`. */
export function activeClaim(thread: FoldedThread, commentId: string, now: Date): ClaimLine | null {
  return claimHolder(thread, commentId, now)?.claim ?? null;
}

/**
 * Whether `actor` may answer comment `commentId` at `now` (spec 8.4). A
 * person (an actor without `via`) always may. An agent may when the comment
 * has no holder or the holder's actor is the same actor, by `name` and `via`.
 */
export function mayAnswer(thread: FoldedThread, commentId: string, actor: Actor, now: Date): boolean {
  if (!isAgent(actor)) return true;
  const holder = claimHolder(thread, commentId, now);
  return holder === null || sameActor(holder.claim.actor, actor);
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/**
 * Normalize a tree path: POSIX separators, no leading slash, `.` and empty
 * segments dropped, `..` resolved. Throws `outside` for a path that is
 * absolute or climbs above the root, and `invalid_path` for one holding a
 * backslash or a NUL character. The root itself is `""`.
 */
export function normalizePath(p: string): string {
  if (typeof p !== "string" || p.includes("\0") || p.includes("\\")) throw new AquaMarkError("invalid_path", "invalid path");
  if (p.startsWith("/")) throw new AquaMarkError("outside", "path is outside the tree");
  const out: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") {
      if (out.length === 0) throw new AquaMarkError("outside", "path is outside the tree");
      out.pop();
    } else out.push(seg);
  }
  return out.join("/");
}

function joinPath(...parts: string[]): string {
  return parts.filter((p) => p !== "").join("/");
}

function dirOf(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

function baseOf(p: string): string {
  return p.slice(p.lastIndexOf("/") + 1);
}

function isKey(key: string): boolean {
  return KEY_PATTERN.test(key) && key !== "." && key !== "..";
}

/** A file name a manifest may hold: not empty, not `.` or `..`, no path separator (spec 6.2, 12.3). */
export function isDocumentName(name: string): boolean {
  return name !== "" && name !== "." && name !== ".." && !/[/\\\0]/.test(name);
}

async function exists(store: FileStore, p: string): Promise<boolean> {
  return (await store.size(p)) !== null || (await store.isDirectory(p));
}

async function isFile(store: FileStore, p: string): Promise<boolean> {
  return (await store.size(p)) !== null && !(await store.isDirectory(p));
}

/** Read a file only if it holds at most `max` bytes; null if missing or larger. */
async function readBounded(store: FileStore, p: string, max: number): Promise<string | null> {
  const size = await store.size(p);
  if (size === null || size > max) return null;
  return store.readText(p);
}

// ---------------------------------------------------------------------------
// Sidecar (spec 6)
// ---------------------------------------------------------------------------

/** Parse and check `manifest.json`. Returns null if it is malformed or `document` holds a path separator. */
export function parseManifest(text: string): Manifest | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlainObject(value)) return null;
  if (typeof value.aquamark !== "string" || typeof value.key !== "string" || typeof value.document !== "string") return null;
  if (!isDocumentName(value.document)) return null;
  return value as Manifest;
}

/** The paths of the sidecar with `key` for the document at `docPath`. */
export function sidecarPaths(docPath: string, key: string): SidecarRef {
  const doc = normalizePath(docPath);
  if (!isKey(key)) throw new AquaMarkError("invalid_key", "invalid sidecar key");
  const dir = joinPath(dirOf(doc), SIDECAR_DIR, key);
  return { key, dir, manifestPath: `${dir}/manifest.json`, commentsPath: `${dir}/comments/comments.jsonl` };
}

/** Every token that appears in a marker in `doc`, paired or not. */
function markerTokens(doc: string): Set<string> {
  const out = new Set<string>();
  for (const m of doc.matchAll(/<!--(?:mica:(?:c|s[+-]?)|\/mica:[cs]):([A-Za-z0-9_-]{6,32})-->/g)) if (m[1]) out.add(m[1]);
  return out;
}

/**
 * Find a document's sidecar (spec 6.3): by manifest, then by a thread token
 * that also appears in a marker in the document, else none. More than one
 * candidate at either step is `ambiguous_sidecar`.
 *
 * Only folders directly inside the document's own `.mica` folder whose names
 * are keys count; the folder's name is the key. Step 2 skips a sidecar whose
 * valid manifest names another document that exists: it belongs to that one.
 */
export async function findSidecar(store: FileStore, docPath: string): Promise<SidecarLookup> {
  const doc = normalizePath(docPath);
  const folder = dirOf(doc);
  const name = baseOf(doc);
  const micaDir = joinPath(folder, SIDECAR_DIR);
  const entries = [...((await store.list(micaDir)) ?? [])].sort(compareCodeUnits);
  const sidecars: { ref: SidecarRef; manifest: Manifest | null }[] = [];
  for (const entry of entries) {
    if (!isKey(entry) || !(await store.isDirectory(joinPath(micaDir, entry)))) continue;
    const ref = sidecarPaths(doc, entry);
    const text = await readBounded(store, ref.manifestPath, MANIFEST_MAX_BYTES);
    sidecars.push({ ref, manifest: text === null ? null : parseManifest(text) });
  }
  const named = sidecars.filter((s) => s.manifest?.document === name);
  if (named.length > 1) return { status: "ambiguous_sidecar", candidates: named.map((s) => s.ref) };
  if (named[0]) return { status: "found", sidecar: named[0].ref, via: "manifest", repairManifest: false };

  if (sidecars.length === 0) return { status: "none" };
  const docText = (await isFile(store, doc)) ? await store.readText(doc) : null;
  const tokens = markerTokens(docText ?? "");
  if (tokens.size === 0) return { status: "none" };
  const candidates: SidecarRef[] = [];
  for (const s of sidecars) {
    if (s.manifest && (await isFile(store, joinPath(folder, s.manifest.document)))) continue;
    const text = await readBounded(store, s.ref.commentsPath, LIMITS.fileBytes);
    if (text === null) continue;
    if (parseLines(text).some((p) => p.ok && tokens.has(p.line.thread))) candidates.push(s.ref);
  }
  if (candidates.length > 1) return { status: "ambiguous_sidecar", candidates };
  if (candidates[0]) return { status: "found", sidecar: candidates[0], via: "token", repairManifest: true };
  return { status: "none" };
}

function manifestText(m: Record<string, unknown>): string {
  return JSON.stringify(m, null, 2) + "\n";
}

/**
 * Create a sidecar for a document that has none: mint a random key unless one
 * is given, and write its manifest. Refuses to overwrite an existing sidecar
 * (`sidecar_exists`). It does not look for one first; `ensureSidecar` does.
 */
export async function createSidecar(store: FileStore, docPath: string, key?: string): Promise<SidecarRef> {
  const ref = sidecarPaths(docPath, key ?? mint(MINTED_LENGTH));
  const name = baseOf(normalizePath(docPath));
  if (!isDocumentName(name)) throw new AquaMarkError("invalid_document_name", "invalid document name");
  if (await exists(store, ref.dir)) throw new AquaMarkError("sidecar_exists", `a sidecar with this key already exists in ${dirOf(ref.dir)}`);
  await store.writeText(ref.manifestPath, manifestText({ aquamark: SPEC_VERSION, key: ref.key, document: name }));
  return ref;
}

/**
 * Rewrite a sidecar's manifest to name `documentName`, keeping unknown keys.
 * `key` is set to the folder's key, and `aquamark` to this version if it was
 * not a string. A manifest that is not a JSON object is replaced.
 */
export async function repairManifest(store: FileStore, sidecar: SidecarRef, documentName: string): Promise<void> {
  if (!isDocumentName(documentName)) throw new AquaMarkError("invalid_document_name", "invalid document name");
  const text = await readBounded(store, sidecar.manifestPath, MANIFEST_MAX_BYTES);
  let m: Record<string, unknown> = {};
  if (text !== null) {
    try {
      const value: unknown = JSON.parse(text);
      if (isPlainObject(value)) m = { ...value };
    } catch {
      // A manifest that does not parse is replaced.
    }
  }
  if (typeof m.aquamark !== "string") m.aquamark = SPEC_VERSION;
  m.key = sidecar.key;
  m.document = documentName;
  await store.writeText(sidecar.manifestPath, manifestText(m));
}

/**
 * The sidecar for a document, creating it on first need (spec 6.3, step 3).
 * Repairs the manifest when found by token. Throws `ambiguous_sidecar`.
 */
export async function ensureSidecar(store: FileStore, docPath: string): Promise<SidecarRef> {
  const lookup = await findSidecar(store, docPath);
  if (lookup.status === "ambiguous_sidecar") throw new AquaMarkError("ambiguous_sidecar", `${lookup.candidates.length} sidecars qualify`);
  if (lookup.status === "none") return createSidecar(store, docPath);
  if (lookup.repairManifest) await repairManifest(store, lookup.sidecar, baseOf(normalizePath(docPath)));
  return lookup.sidecar;
}

/**
 * Read and fold a sidecar's threads, checking the size bound before reading
 * (spec 7.5). A missing file folds to no threads. A file over the bound
 * throws `file_too_large`.
 */
export async function readThreads(store: FileStore, sidecar: SidecarRef): Promise<FoldResult> {
  const size = await store.size(sidecar.commentsPath);
  if (size === null) return fold("");
  if (size > LIMITS.fileBytes) throw new AquaMarkError("file_too_large", `${sidecar.commentsPath} is over ${LIMITS.fileBytes} bytes`);
  return fold((await store.readText(sidecar.commentsPath)) ?? "");
}

type FileState = { tooLarge: true } | { tooLarge: false; text: string | null };

async function readState(store: FileStore, p: string): Promise<FileState> {
  const size = await store.size(p);
  if (size === null) return { tooLarge: false, text: null };
  if (size > LIMITS.fileBytes) return { tooLarge: true };
  return { tooLarge: false, text: await store.readText(p) };
}

/**
 * Append one line (spec 8.1, 8.2): validate it, check the size bound, append,
 * read back, append once more if the line is missing, and report failure
 * rather than claim success.
 *
 * A line whose `id` another line in the file already has is `invalid_line`;
 * the same line already present counts as appended, with no attempt. When the
 * file does not end in a newline, one is written before the line so it cannot
 * join a partial last line.
 */
export async function appendLine(store: FileStore, sidecar: SidecarRef, line: ThreadLine): Promise<AppendResult> {
  if (validateLine(line).length > 0) return { ok: false, error: "invalid_line", attempts: 0 };
  const serialized = serializeLine(line);
  const raw = serialized.slice(0, -1);
  const path = sidecar.commentsPath;
  let state = await readState(store, path);
  if (state.tooLarge) return { ok: false, error: "file_too_large", attempts: 0 };
  for (const p of parseLines(state.text ?? "")) {
    if (p.ok && p.line.id === line.id) {
      return p.raw === raw ? { ok: true, line, attempts: 0 } : { ok: false, error: "invalid_line", attempts: 0 };
    }
  }
  let attempts = 0;
  while (attempts < 2) {
    if (state.tooLarge) return { ok: false, error: "not_confirmed", attempts };
    const text = state.text ?? "";
    const chunk = (text !== "" && !text.endsWith("\n") ? "\n" : "") + serialized;
    if (utf8Length(text) + utf8Length(chunk) > LIMITS.fileBytes) return { ok: false, error: "file_too_large", attempts };
    await store.appendText(path, chunk);
    attempts++;
    state = await readState(store, path);
    if (!state.tooLarge && physicalLines(state.text ?? "").includes(raw)) return { ok: true, line, attempts };
  }
  return { ok: false, error: "not_confirmed", attempts };
}

/**
 * Rename a document and update its manifest; or move it to another folder and
 * move its sidecar with it (spec 6.3, last paragraph).
 *
 * Every check runs before anything changes: `not_found`, `exists`,
 * `ambiguous_sidecar`, and `sidecar_exists` when the new folder already has a
 * sidecar with the same key. A sidecar found by token is repaired on the way.
 */
export async function moveDocument(store: FileStore, fromPath: string, toPath: string): Promise<void> {
  const from = normalizePath(fromPath);
  const to = normalizePath(toPath);
  const name = baseOf(to);
  if (!isDocumentName(name)) throw new AquaMarkError("invalid_document_name", "invalid document name");
  if (!(await isFile(store, from))) throw new AquaMarkError("not_found", `${from} does not exist`);
  if (await exists(store, to)) throw new AquaMarkError("exists", `${to} already exists`);
  const lookup = await findSidecar(store, from);
  if (lookup.status === "ambiguous_sidecar") throw new AquaMarkError("ambiguous_sidecar", `${lookup.candidates.length} sidecars qualify`);
  let target: SidecarRef | null = null;
  if (lookup.status === "found") {
    target = dirOf(from) === dirOf(to) ? lookup.sidecar : sidecarPaths(to, lookup.sidecar.key);
    if (target !== lookup.sidecar && (await exists(store, target.dir))) {
      throw new AquaMarkError("sidecar_exists", `a sidecar with this key already exists in ${dirOf(target.dir)}`);
    }
  }
  await store.rename(from, to);
  if (lookup.status !== "found" || !target) return;
  if (target !== lookup.sidecar) await store.rename(lookup.sidecar.dir, target.dir);
  if (lookup.repairManifest || name !== baseOf(from)) await repairManifest(store, target, name);
}

/** What `followDocument` did. */
export type FollowOutcome =
  /** The document had no sidecar: nothing to do. */
  | { status: "none" }
  /** The manifest now names the new file name; the sidecar did not move. */
  | { status: "renamed"; sidecar: string }
  /** The sidecar moved to the new folder, and its manifest was repaired if needed. */
  | { status: "moved"; from: string; sidecar: string }
  /** The new folder already has a sidecar with the same key: nothing was changed. */
  | { status: "collision"; sidecar: string; target: string }
  /** More than one sidecar qualifies: nothing was changed, and a person must choose (spec 6.3, step 4). */
  | { status: "ambiguous_sidecar"; candidates: number }
  /** The old and the new path are the same. */
  | { status: "skipped" };

/**
 * Bring a document's sidecar along after the document itself was already
 * renamed or moved from `fromPath` to `toPath` (spec 6.3, last paragraph).
 * This is for hosts that learn of a move after it happened; a tool that moves
 * the document itself uses `moveDocument`.
 *
 * 1. In the old folder, find the sidecar whose manifest names the old file
 *    name; failing that, one whose threads share a token with a marker in the
 *    document's text (spec 6.3, step 2). That text is `text` when given, else
 *    what the store holds at `toPath`.
 * 2. Renamed in the same folder: repair the manifest to the new name.
 * 3. Moved to another folder: move `<old>/.mica/<key>` to `<new>/.mica/<key>`,
 *    or report `collision` when that folder already has a sidecar with the
 *    key; then repair the manifest if the name changed or the sidecar was
 *    found by token.
 *
 * Nothing is changed for `none`, `collision`, `ambiguous_sidecar` and
 * `skipped`. Throws `invalid_document_name` for a new name no manifest can hold.
 */
export async function followDocument(store: FileStore, fromPath: string, toPath: string, text?: string): Promise<FollowOutcome> {
  const from = normalizePath(fromPath);
  const to = normalizePath(toPath);
  if (from === to) return { status: "skipped" };
  const name = baseOf(to);
  if (!isDocumentName(name)) throw new AquaMarkError("invalid_document_name", "invalid document name");

  // The lookup of spec 6.3, as if the document were still at its old path with its current text.
  const current = text ?? ((await isFile(store, to)) ? await store.readText(to) : null);
  const lookup = await findSidecar(withDocument(store, from, () => current), from);
  if (lookup.status === "none") return { status: "none" };
  if (lookup.status === "ambiguous_sidecar") return { status: "ambiguous_sidecar", candidates: lookup.candidates.length };

  const sidecar = lookup.sidecar;
  if (dirOf(from) === dirOf(to)) {
    await repairManifest(store, sidecar, name);
    return { status: "renamed", sidecar: sidecar.dir };
  }
  const target = sidecarPaths(to, sidecar.key);
  if (await exists(store, target.dir)) return { status: "collision", sidecar: sidecar.dir, target: target.dir };
  await store.rename(sidecar.dir, target.dir);
  if (lookup.repairManifest || name !== baseOf(from)) await repairManifest(store, target, name);
  return { status: "moved", from: sidecar.dir, sidecar: target.dir };
}

// ---------------------------------------------------------------------------
// Conflict copies (spec 8.3)
// ---------------------------------------------------------------------------

/**
 * The conflict copies a sync tool left beside a sidecar's `comments.jsonl`:
 * every other file in its `comments/` folder whose name starts with
 * `comments` and ends in `.jsonl`, such as `comments (copy 2).jsonl`. Paths,
 * in the order the store lists them.
 */
export async function conflictCopies(store: FileStore, sidecar: SidecarRef): Promise<string[]> {
  const dir = dirOf(sidecar.commentsPath);
  const main = baseOf(sidecar.commentsPath);
  const out: string[] = [];
  for (const name of (await store.list(dir)) ?? []) {
    if (name === main || !name.startsWith("comments") || !name.endsWith(".jsonl")) continue;
    const p = joinPath(dir, name);
    if (!(await store.isDirectory(p))) out.push(p);
  }
  return out;
}

/** The text of `comments.jsonl`, or `""` when it is missing. Throws `file_too_large` (spec 7.5). */
async function readComments(store: FileStore, sidecar: SidecarRef): Promise<string> {
  const size = await store.size(sidecar.commentsPath);
  if (size === null) return "";
  if (size > LIMITS.fileBytes) throw new AquaMarkError("file_too_large", `${sidecar.commentsPath} is over ${LIMITS.fileBytes} bytes`);
  return (await store.readText(sidecar.commentsPath)) ?? "";
}

/** A sidecar's threads with its conflict copies merged in. */
export interface MergedThreads {
  folded: FoldResult;
  /** The conflict copies found beside `comments.jsonl`, as `conflictCopies` lists them. */
  copies: string[];
}

/**
 * Read and fold a sidecar's threads as the merge of `comments.jsonl` and its
 * conflict copies (spec 8.3), writing nothing. With no copies, this folds
 * `comments.jsonl` alone, as `readThreads` does. A copy over the size bound
 * of spec 7.5 is left out; `comments.jsonl` over it throws `file_too_large`.
 */
export async function readMergedThreads(store: FileStore, sidecar: SidecarRef): Promise<MergedThreads> {
  const main = await readComments(store, sidecar);
  const copies = await conflictCopies(store, sidecar);
  let merged = main;
  for (const copy of copies) {
    const text = await readBounded(store, copy, LIMITS.fileBytes);
    if (text !== null) merged = mergeCopies(merged, text);
  }
  return { folded: fold(merged), copies };
}

/** The id of a line that takes part in merge ordering, or null. */
function orderedId(raw: string): string | null {
  return mergeKey(raw)?.id ?? null;
}

/**
 * Append one line exactly as given, with read-back (spec 8.2): the steps of
 * `appendLine`, for a line that must keep its bytes. False when the line was
 * already there.
 */
async function appendRaw(store: FileStore, p: string, raw: string): Promise<boolean> {
  let text = (await readBounded(store, p, LIMITS.fileBytes)) ?? "";
  if (physicalLines(text).includes(raw)) return false;
  for (let attempt = 0; attempt < 2; attempt++) {
    const chunk = (text !== "" && !text.endsWith("\n") ? "\n" : "") + raw + "\n";
    if (utf8Length(text) + utf8Length(chunk) > LIMITS.fileBytes) throw new AquaMarkError("file_too_large", `${p} would exceed its size bound`);
    await store.appendText(p, chunk);
    text = (await readBounded(store, p, LIMITS.fileBytes)) ?? "";
    if (physicalLines(text).includes(raw)) return true;
  }
  throw new AquaMarkError("not_confirmed", `a merged line could not be confirmed in ${p}`);
}

/**
 * Merge conflict copies into `comments.jsonl` (spec 8.3) without rewriting
 * it: append, byte for byte and in the order of the merge (by `ts`, ties
 * broken by `id`), each line of a copy whose `id` the file does not hold.
 * Lines already in the file never change or move, so the file stays
 * append-only (8.1), though not sorted as a whole. Copies are left where they
 * are, since another writer may still be reading them. Lines without an `id`
 * or a valid `ts` are not carried over, and a copy over the size bound is
 * skipped.
 *
 * Returns how many lines were appended. Throws `file_too_large` and
 * `not_confirmed` when a line cannot be appended and confirmed.
 */
export async function mergeConflictCopies(store: FileStore, sidecar: SidecarRef): Promise<number> {
  let added = 0;
  for (const copy of await conflictCopies(store, sidecar)) {
    const other = await readBounded(store, copy, LIMITS.fileBytes);
    if (other === null) continue;
    const main = await readComments(store, sidecar);
    const have = new Set(physicalLines(main).map(orderedId).filter((id): id is string => id !== null));
    for (const raw of physicalLines(mergeCopies(main, other))) {
      const id = orderedId(raw);
      if (id === null || have.has(id)) continue;
      if (await appendRaw(store, sidecar.commentsPath, raw)) added++;
      have.add(id);
    }
  }
  return added;
}

// ---------------------------------------------------------------------------
// Stores
// ---------------------------------------------------------------------------

/**
 * A `FileStore` held in memory, for tests and for tools that stage changes.
 * Folders exist while a file is inside them. Paths go through `normalizePath`,
 * so nothing climbs above the root. `files()` returns a copy of every file.
 */
export function memoryStore(files?: Record<string, string>): FileStore & { files(): Record<string, string> } {
  const map = new Map<string, string>();
  for (const [p, text] of Object.entries(files ?? {})) map.set(normalizePath(p), text);
  const isDir = (p: string): boolean => {
    if (p === "") return true;
    for (const k of map.keys()) if (k.startsWith(p + "/")) return true;
    return false;
  };
  const writable = (p: string): string => {
    const n = normalizePath(p);
    if (n === "" || isDir(n)) throw new AquaMarkError("is_directory", `${n || "the root"} is a folder`);
    return n;
  };
  return {
    async readText(p) {
      return map.get(normalizePath(p)) ?? null;
    },
    async size(p) {
      const text = map.get(normalizePath(p));
      return text === undefined ? null : utf8Length(text);
    },
    async writeText(p, text) {
      map.set(writable(p), text);
    },
    async appendText(p, text) {
      const n = writable(p);
      map.set(n, (map.get(n) ?? "") + text);
    },
    async list(dir) {
      const n = normalizePath(dir);
      if (!isDir(n)) return null;
      const prefix = n === "" ? "" : n + "/";
      const names = new Set<string>();
      for (const k of map.keys()) if (k.startsWith(prefix)) names.add(k.slice(prefix.length).split("/")[0] as string);
      return [...names].sort(compareCodeUnits);
    },
    async isDirectory(p) {
      return isDir(normalizePath(p));
    },
    async rename(fromP, toP) {
      const from = normalizePath(fromP);
      const to = normalizePath(toP);
      if (map.has(to) || isDir(to)) throw new AquaMarkError("exists", `${to} already exists`);
      const text = map.get(from);
      if (text !== undefined) {
        map.set(to, text);
        map.delete(from);
        return;
      }
      if (from === "" || !isDir(from)) throw new AquaMarkError("not_found", `${from} does not exist`);
      if (to.startsWith(from + "/")) throw new AquaMarkError("invalid_path", "cannot move a folder into itself");
      for (const [k, v] of [...map.entries()]) {
        if (!k.startsWith(from + "/")) continue;
        map.set(to + k.slice(from.length), v);
        map.delete(k);
      }
    },
    files() {
      return Object.fromEntries(map);
    },
  };
}

/**
 * A store that reads one document's text from `current()` instead of
 * `store`: for a host whose editor holds newer text than the storage, such
 * as an edit not yet saved. The sidecar lookup reads the document to match
 * thread tokens (spec 6.3, step 2), and must see the text an edit was planned
 * against. `null` means the document does not exist. Writes, listings and
 * every other path still go to `store`.
 */
export function withDocument(store: FileStore, docPath: string, current: () => string | null): FileStore {
  const doc = normalizePath(docPath);
  const isDoc = (p: string): boolean => normalizePath(p) === doc;
  return {
    ...store,
    async readText(p) {
      return isDoc(p) ? current() : store.readText(p);
    },
    async size(p) {
      if (!isDoc(p)) return store.size(p);
      const text = current();
      return text === null ? null : utf8Length(text);
    },
    async isDirectory(p) {
      return isDoc(p) ? false : store.isDirectory(p);
    },
  };
}

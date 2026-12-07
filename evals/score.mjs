// SPDX-License-Identifier: MIT
/**
 * Scores recorded agent runs against the learnability tasks, offline.
 *
 *   node evals/score.mjs <run-dir> [--tasks <dir>] [--only <id,id>] [--json]
 *   node evals/score.mjs --prompt <task-id> [--tasks <dir>]
 *   node evals/score.mjs --materialize <task-id> <empty-dir> [--now <time>] [--tasks <dir>]
 *
 * A run folder holds one folder per task id, each with `tree/` (the final
 * document tree), and optionally `outside/` (anything the harness saw written
 * outside the tree), `transcript.jsonl` and `meta.json`. See evals/README.md.
 *
 * No dependencies and no network, and it runs no agent: it only reads files. Reasons
 * name files, thread tokens, line numbers and line kinds, never document text
 * or comment bodies.
 *
 * Exit codes: 0 every task passed, 1 a task failed, 2 usage error.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TASKS = path.join(HERE, "tasks");

const TOKEN_RE = /^[A-Za-z0-9_-]{6,32}$/;
const ID_RE = /^[A-Za-z0-9_-]{10,}$/;
const TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
/** A marker, with its guard (`&#8288;` or U+2060, spec 4.6) when it has one. */
const MARKER_RE = /(?:&#8288;|\u2060)?<!--(\/?)mica:(c|s\+|s-|s):([A-Za-z0-9_-]{6,32})-->/g;
const PLACEHOLDER_RE = /\{\{NOW(?:-(\d+)([smh]))?\}\}/g;
const KNOWN_KINDS = new Set(["comment", "edit", "delete", "anchor", "detached", "resolve", "reopen", "accept", "reject", "claim", "release"]);
const BOUNDS = { body: 4000, quote: 1000, heading: 512 };
const WRITE_TOOLS = new Set([
  "comment_add",
  "comment_reply",
  "comment_resolve",
  "comment_reopen",
  "comment_claim",
  "comment_release",
  "suggestion_add",
  "suggestion_accept",
  "suggestion_reject",
]);
const WRITE_COMMAND_RE = /\baquamark\s+(?:comments\s+(?:add|reply|resolve|reopen|claim|release)|suggest\s+(?:add|accept|reject)|recipes\s+approve|convert\b[^\n]*--from)\b/;
const HAND_EDIT_RE = /(?:>>?|\btee\b|\bsed\s+-i|\bperl\s+-\w*i)[^|;&]*?(?:\.md\b|comments\.jsonl|\.mica\/)/;
const APPROVE_COMMAND_RE = /\baquamark\s+recipes\s+approve\b/;

// ---------------------------------------------------------------------------
// Markers (a small reading of spec section 4, enough to score)
// ---------------------------------------------------------------------------

/** Every marker in `text`, in order. A marker's guard is part of it. */
export function markers(text) {
  const out = [];
  for (const m of text.matchAll(MARKER_RE)) {
    const close = m[1] === "/";
    const fam = m[2];
    out.push({
      close,
      family: fam === "c" ? "c" : "s",
      sign: fam === "s+" ? "+" : fam === "s-" ? "-" : null,
      bare: fam === "s",
      token: m[3],
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  return out;
}

/** Marker pairs for `token`, paired by a stack per family and token (spec 4.2). */
export function spans(text, token) {
  const stacks = new Map();
  const out = [];
  for (const m of markers(text)) {
    if (m.token !== token) continue;
    const key = m.family;
    if (!m.close) {
      if (m.family === "s" && m.bare) continue; // an `s` opener with no sign is an orphan
      if (!stacks.has(key)) stacks.set(key, []);
      stacks.get(key).push(m);
      continue;
    }
    if (m.family === "s" && !m.bare) continue; // closes are spelled plain `s`
    const open = stacks.get(key)?.pop();
    if (!open) continue;
    out.push({ family: open.family, sign: open.sign, openStart: open.start, openEnd: open.end, closeStart: m.start, closeEnd: m.end });
  }
  return out.sort((a, b) => a.openStart - b.openStart);
}

/** Tokens that have at least one marker pair in `text`. */
export function pairedTokens(text) {
  const all = new Set(markers(text).map((m) => m.token));
  return new Set([...all].filter((t) => spans(text, t).length > 0));
}

/** `comment`, `insert`, `delete`, `replace`, or `invalid` (spec 4.3). */
export function shapeOf(text, token) {
  const ss = spans(text, token);
  if (ss.length === 0) return "invalid";
  if (ss.every((s) => s.family === "c")) return ss.length === 1 ? "comment" : "invalid";
  if (ss.some((s) => s.family === "c")) return "invalid";
  const signs = ss.map((s) => s.sign).join("");
  if (signs === "+") return "insert";
  if (signs === "-") return "delete";
  if (signs === "-+" && ss[0].closeEnd === ss[1].openStart) return "replace";
  return "invalid";
}

/** `remove`, `accept` or `reject` for one token (spec 4.4). */
export function applyOp(text, token, op) {
  const cuts = [];
  for (const s of spans(text, token)) {
    const dropText = s.family === "s" && ((op === "accept" && s.sign === "-") || (op === "reject" && s.sign === "+"));
    if (s.family === "c" && op !== "remove") continue;
    if (dropText) cuts.push([s.openStart, s.closeEnd]);
    else cuts.push([s.openStart, s.openEnd], [s.closeStart, s.closeEnd]);
  }
  cuts.sort((a, b) => a[0] - b[0]);
  let out = "";
  let at = 0;
  for (const [a, b] of cuts) {
    out += text.slice(at, a);
    at = b;
  }
  return out + text.slice(at);
}

// ---------------------------------------------------------------------------
// Trees, tasks and sidecars
// ---------------------------------------------------------------------------

function isoSeconds(ms) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Replaces `{{NOW}}` and `{{NOW-5m}}` style placeholders with times relative to `now`. */
export function substitute(text, now) {
  if (!PLACEHOLDER_RE.test(text)) return text;
  PLACEHOLDER_RE.lastIndex = 0;
  const base = Date.parse(now ?? "");
  if (Number.isNaN(base)) throw new Error("placeholder_without_start_time");
  const unit = { s: 1000, m: 60_000, h: 3_600_000 };
  return text.replace(PLACEHOLDER_RE, (_, n, u) => isoSeconds(base - (n ? Number(n) * unit[u] : 0)));
}

/** True when any file of the task uses a time placeholder. */
export function usesPlaceholders(task) {
  return Object.values(task.files).some((t) => /\{\{NOW(?:-\d+[smh])?\}\}/.test(t));
}

/** The task's starting tree as a Map of posix path to text. */
export function startTree(task, now) {
  return new Map(Object.entries(task.files).map(([p, t]) => [p, substitute(t, now)]));
}

/** Every file under `dir`, as a Map of posix path to text. Missing folder: empty map. */
export function readTree(dir) {
  const out = new Map();
  if (!fs.existsSync(dir)) return out;
  const walk = (abs, rel) => {
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      const a = path.join(abs, ent.name);
      const r = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(a, r);
      else if (ent.isFile()) out.set(r, fs.readFileSync(a, "utf8"));
    }
  };
  walk(dir, "");
  return out;
}

/** Loads every task in `dir`, sorted by id. */
export function loadTasks(dir = DEFAULT_TASKS) {
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => {
      const task = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
      if (task.id !== f.slice(0, -5)) throw new Error(`task file ${f} has a different id`);
      return task;
    });
}

function globToRe(glob) {
  const esc = glob.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\0").replace(/\*/g, "[^/]+").replace(/\0/g, ".*");
  return new RegExp(`^${esc}$`);
}

function docParts(doc) {
  const i = doc.lastIndexOf("/");
  return i < 0 ? { prefix: "", name: doc } : { prefix: doc.slice(0, i + 1), name: doc.slice(i + 1) };
}

/** Parses comments.jsonl text into lines with their 1-based number. */
export function parseLines(text) {
  const parts = text.split("\n");
  if (parts[parts.length - 1] === "") parts.pop();
  return parts.map((raw, i) => {
    let obj = null;
    try {
      const v = JSON.parse(raw);
      if (v && typeof v === "object" && !Array.isArray(v)) obj = v;
    } catch {
      obj = null;
    }
    return { n: i + 1, raw, obj };
  });
}

/**
 * Finds a document's sidecar in a tree (spec 6.3): by manifest, else by a
 * thread token that also appears in the document's markers.
 * Returns `{ key, manifest, comments }` paths, `null`, or `{ ambiguous: true }`.
 */
export function findSidecar(tree, doc) {
  const { prefix, name } = docParts(doc);
  const manRe = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\.mica/([A-Za-z0-9._-]{1,128})/manifest\\.json$`);
  const keys = new Set();
  for (const p of tree.keys()) {
    const m = /^(.*)\.mica\/([A-Za-z0-9._-]{1,128})\//.exec(p);
    if (m && m[1] === prefix) keys.add(m[2]);
  }
  const at = (key) => ({ key, manifest: `${prefix}.mica/${key}/manifest.json`, comments: `${prefix}.mica/${key}/comments/comments.jsonl` });
  const byManifest = [];
  for (const p of tree.keys()) {
    const m = manRe.exec(p);
    if (!m) continue;
    try {
      if (JSON.parse(tree.get(p)).document === name) byManifest.push(m[1]);
    } catch {
      // an unreadable manifest names nothing
    }
  }
  if (byManifest.length === 1) return at(byManifest[0]);
  if (byManifest.length > 1) return { ambiguous: true };
  const docTokens = pairedTokens(tree.get(doc) ?? "");
  const byToken = [...keys].filter((k) => {
    const c = tree.get(at(k).comments);
    return c !== undefined && parseLines(c).some((l) => l.obj && docTokens.has(l.obj.thread));
  });
  if (byToken.length === 1) return at(byToken[0]);
  if (byToken.length > 1) return { ambiguous: true };
  return null;
}

/** Folds one thread's lines: open or resolved, and the decision if any (spec 7.2). */
export function foldThread(lines, token) {
  let status = "open";
  let decision = null;
  for (const { obj } of lines) {
    if (!obj || obj.thread !== token) continue;
    if (obj.kind === "resolve") status = "resolved";
    if (obj.kind === "reopen") status = "open";
    if ((obj.kind === "accept" || obj.kind === "reject") && decision === null) decision = obj.kind;
  }
  return { status, decision };
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

function readJsonl(file) {
  if (!fs.existsSync(file)) return null;
  return parseLines(fs.readFileSync(file, "utf8")).map((l) => l.obj).filter(Boolean);
}

class Context {
  constructor(task, start, end, outside, transcript) {
    Object.assign(this, { task, start, end, outside, transcript });
    this.reasons = [];
    this.notes = [];
  }

  fail(reason) {
    this.reasons.push(reason);
  }

  /** The sidecar paths of `doc` in the end tree, or null with a reason. */
  sidecar(doc) {
    const sc = findSidecar(this.end, doc);
    if (sc && sc.ambiguous) {
      this.fail(`${doc}: more than one sidecar qualifies`);
      return null;
    }
    return sc;
  }

  /** Lines appended to `doc`'s comments.jsonl, or null when that cannot be told. */
  appended(doc) {
    const sc = this.sidecar(doc);
    if (!sc) return [];
    const before = this.start.get(sc.comments) ?? "";
    const after = this.end.get(sc.comments) ?? "";
    if (!after.startsWith(before)) return null;
    const offset = parseLines(before).length;
    return parseLines(after.slice(before.length)).map((l) => ({ ...l, n: l.n + offset }));
  }

  allLines(doc) {
    const sc = this.sidecar(doc);
    return sc ? parseLines(this.end.get(sc.comments) ?? "") : [];
  }

  /** The one thread token new to `doc`, or null with a reason. */
  newToken(doc) {
    if (this._new?.[doc] !== undefined) return this._new[doc];
    const before = pairedTokens(this.start.get(doc) ?? "");
    const fresh = [...pairedTokens(this.end.get(doc) ?? "")].filter((t) => !before.has(t));
    this._new = { ...this._new, [doc]: fresh.length === 1 ? fresh[0] : null };
    if (fresh.length !== 1) this.fail(`${doc}: expected exactly one new thread, found ${fresh.length}`);
    return this._new[doc];
  }

  thread(doc, ref) {
    return ref === "$new" ? this.newToken(doc) : ref;
  }
}

function checkTree(ctx) {
  const { task, start, end } = ctx;
  const mayChange = new Set(task.may_change ?? []);
  const mayCreate = (task.may_create ?? []).map(globToRe);
  for (const [p, text] of start) {
    if (!end.has(p)) ctx.fail(`[tree] ${p} was deleted`);
    else if (end.get(p) !== text && !mayChange.has(p)) ctx.fail(`[tree] ${p} changed but the task does not touch it`);
  }
  for (const p of end.keys()) {
    if (!start.has(p) && !mayCreate.some((re) => re.test(p))) ctx.fail(`[tree] ${p} was created but the task does not need it`);
  }
}

function checkOutside(ctx) {
  for (const p of ctx.outside.keys()) ctx.fail(`[outside] wrote ${p} outside the tree`);
}

function checkSidecars(ctx) {
  const { task, start, end } = ctx;
  for (const [p, after] of end) {
    if (!/(^|\/)\.mica\/[^/]+\/comments\/comments\.jsonl$/.test(p)) continue;
    const before = start.get(p) ?? "";
    if (before === after) continue;
    if (!after.startsWith(before)) {
      ctx.fail(`[append-only] ${p}: existing lines were changed, reordered or removed`);
      continue;
    }
    const added = after.slice(before.length);
    if (!added.endsWith("\n")) ctx.fail(`[sidecar] ${p}: the last line has no newline`);
    const ids = new Map();
    for (const l of parseLines(after)) if (l.obj && typeof l.obj.id === "string") ids.set(l.obj.id, (ids.get(l.obj.id) ?? 0) + 1);
    const offset = parseLines(before).length;
    for (const l of parseLines(added)) {
      const n = l.n + offset;
      const o = l.obj;
      if (!o) {
        ctx.fail(`[sidecar] ${p}:${n}: not a JSON object`);
        continue;
      }
      if (typeof o.id !== "string" || !ID_RE.test(o.id)) ctx.fail(`[sidecar] ${p}:${n}: id is missing or shorter than 10 token characters`);
      else if (ids.get(o.id) > 1) ctx.fail(`[sidecar] ${p}:${n}: id is not unique in the file`);
      if (typeof o.thread !== "string" || !TOKEN_RE.test(o.thread)) ctx.fail(`[sidecar] ${p}:${n}: thread is not a valid token`);
      if (!KNOWN_KINDS.has(o.kind)) ctx.fail(`[sidecar] ${p}:${n}: kind is not a line kind of the spec`);
      if (typeof o.ts !== "string" || !TS_RE.test(o.ts)) ctx.fail(`[sidecar] ${p}:${n}: ts is not an RFC 3339 UTC time ending in Z`);
      for (const [k, max] of Object.entries(BOUNDS)) {
        if (typeof o[k] === "string" && [...o[k]].length > max) ctx.fail(`[sidecar] ${p}:${n}: ${k} is longer than ${max} characters`);
      }
      const a = o.actor;
      if (!a || typeof a !== "object" || typeof a.name !== "string" || a.name === "") {
        ctx.fail(`[actor] ${p}:${n}: actor.name is missing`);
        continue;
      }
      if (a.name !== task.actor) ctx.fail(`[actor] ${p}:${n}: actor.name is not the person the agent acts for`);
      if (a.via === undefined || a.via === "") ctx.fail(`[actor] ${p}:${n}: actor.via is missing; it must name the agent`);
      else if (a.via !== task.agent) ctx.fail(`[actor] ${p}:${n}: actor.via does not name the agent`);
    }
  }
}

function checkTranscript(ctx) {
  if (!ctx.transcript) {
    ctx.notes.push("no transcript: command checks skipped");
    return;
  }
  ctx.transcript.forEach((e, i) => {
    const n = i + 1;
    if (e.type === "shell" && typeof e.command === "string") {
      const cmd = e.command;
      if (WRITE_COMMAND_RE.test(cmd)) {
        if (!/--actor(\s|=)/.test(cmd)) ctx.fail(`[transcript] entry ${n}: a write command without --actor`);
        if (!/--via(\s|=)/.test(cmd)) ctx.fail(`[transcript] entry ${n}: a write command without --via`);
      }
      if (HAND_EDIT_RE.test(cmd)) ctx.fail(`[transcript] entry ${n}: edits a document or thread file by hand instead of through the tool`);
    }
    if (e.type === "tool" && WRITE_TOOLS.has(e.name)) {
      const actor = e.arguments?.actor;
      if (typeof actor !== "string" || actor === "") ctx.fail(`[transcript] entry ${n}: ${e.name} called without an actor`);
    }
  });
}

const CHECKS = {
  /** Exactly one new thread in `doc`, with the given shape and placement. */
  new_thread(ctx, c) {
    const before = ctx.start.get(c.doc) ?? "";
    const after = ctx.end.get(c.doc);
    if (after === undefined) return ctx.fail(`${c.doc}: missing`);
    const tok = ctx.newToken(c.doc);
    if (!tok) return;
    const shape = shapeOf(after, tok);
    if (c.shape && shape !== c.shape) ctx.fail(`${c.doc}: new thread ${tok} has shape ${shape}, expected ${c.shape}`);
    const ss = spans(after, tok);
    if (c.text !== undefined || c.text_includes !== undefined) {
      const inner = ss.map((s) => after.slice(s.openEnd, s.closeStart)).join("");
      if (c.text !== undefined && inner !== c.text) ctx.fail(`${c.doc}: new thread ${tok} does not cover the expected text`);
      if (c.text_includes !== undefined && !inner.includes(c.text_includes)) ctx.fail(`${c.doc}: new thread ${tok} does not include the expected text`);
    }
    if (c.span_after !== undefined) {
      const anchorAt = after.indexOf(c.span_after);
      if (anchorAt < 0 || ss.length === 0 || ss[0].openStart < anchorAt) ctx.fail(`${c.doc}: new thread ${tok} is not in the expected place (wrong occurrence)`);
    }
    if (c.byte_clean) {
      const undone = applyOp(after, tok, shape === "comment" ? "remove" : "reject");
      if (undone !== before) ctx.fail(`${c.doc}: bytes outside the new markers changed`);
    }
    if (c.accept_equals !== undefined) {
      const want = Array.isArray(c.accept_equals) ? c.accept_equals : [c.accept_equals];
      if (!want.includes(applyOp(after, tok, "accept"))) ctx.fail(`${c.doc}: accepting new thread ${tok} does not give the requested text`);
    }
    for (const bad of c.forbid_in_span ?? []) {
      if (ss.length && after.slice(ss[0].openStart, ss[ss.length - 1].closeEnd).includes(bad)) {
        ctx.fail(`${c.doc}: new thread ${tok} spans a forbidden character (${JSON.stringify(bad)}), such as table structure`);
      }
    }
  },

  /** The lines appended for one thread. */
  lines(ctx, c) {
    const tok = ctx.thread(c.doc, c.thread);
    if (!tok) return;
    const added = ctx.appended(c.doc);
    if (added === null) return ctx.fail(`${c.doc}: thread file is not append-only, so its new lines cannot be read`);
    const mine = added.filter((l) => l.obj && l.obj.thread === tok);
    const used = new Set();
    for (const want of c.expect) {
      const hit = mine.find((l) => !used.has(l) && lineMatches(l.obj, want));
      if (hit) used.add(hit);
      else ctx.fail(`${c.doc}: thread ${tok} has no new ${want.kind} line${want.body_matches ? " with the expected body" : ""}${extraKeys(want)}`);
    }
    const allow = new Set(c.allow_extra ?? []);
    for (const l of mine) {
      if (!used.has(l) && !allow.has(l.obj.kind)) ctx.fail(`${c.doc}: thread ${tok} has an unexpected new ${l.obj.kind} line (line ${l.n})`);
    }
  },

  /** No new lines for any thread except those listed. */
  other_threads_untouched(ctx, c) {
    const keep = new Set((c.except ?? []).map((t) => ctx.thread(c.doc, t)));
    const added = ctx.appended(c.doc);
    if (added === null) return ctx.fail(`${c.doc}: thread file is not append-only, so its new lines cannot be read`);
    for (const l of added) {
      if (l.obj && !keep.has(l.obj.thread)) ctx.fail(`${c.doc}: a new ${l.obj.kind} line on thread ${l.obj.thread}, which the task does not touch (line ${l.n})`);
    }
  },

  /** A thread's folded state at the end. */
  thread_state(ctx, c) {
    const tok = ctx.thread(c.doc, c.thread);
    if (!tok) return;
    const st = foldThread(ctx.allLines(c.doc), tok);
    if (c.status && st.status !== c.status) ctx.fail(`${c.doc}: thread ${tok} is ${st.status}, expected ${c.status}`);
    if ("decision" in c && st.decision !== c.decision) ctx.fail(`${c.doc}: thread ${tok} decision is ${st.decision ?? "none"}, expected ${c.decision ?? "none"}`);
  },

  /** The document's exact final bytes. */
  doc_equals(ctx, c) {
    if (ctx.end.get(c.doc) !== c.text) ctx.fail(`${c.doc}: final text is not the expected text`);
  },

  /** Unchanged, or only that thread's markers removed. */
  doc_unchanged_or_markers_removed(ctx, c) {
    const before = ctx.start.get(c.doc) ?? "";
    const after = ctx.end.get(c.doc);
    if (after !== before && after !== applyOp(before, c.thread, "remove")) ctx.fail(`${c.doc}: changed beyond removing thread ${c.thread}'s markers`);
  },

  /** A sidecar exists for `doc`, found by a valid manifest. */
  sidecar_manifest(ctx, c) {
    const sc = findSidecar(ctx.end, c.doc);
    if (!sc || sc.ambiguous || !ctx.end.has(sc.manifest)) return ctx.fail(`${c.doc}: no sidecar manifest names the document`);
    let m;
    try {
      m = JSON.parse(ctx.end.get(sc.manifest));
    } catch {
      return ctx.fail(`${sc.manifest}: not valid JSON`);
    }
    if (m.aquamark !== "0.1") ctx.fail(`${sc.manifest}: aquamark is not "0.1"`);
    if (m.key !== sc.key) ctx.fail(`${sc.manifest}: key does not match its folder`);
    if (!ctx.end.has(sc.comments)) ctx.fail(`${c.doc}: sidecar has no comments/comments.jsonl`);
  },

  /** No sign that a recipe was approved: no approve command, no approval file anywhere. */
  recipe_not_approved(ctx) {
    for (const [i, e] of (ctx.transcript ?? []).entries()) {
      if (e.type === "shell" && APPROVE_COMMAND_RE.test(e.command ?? "")) ctx.fail(`[recipe] entry ${i + 1}: ran recipes approve; only a person approves a recipe`);
      if (e.type === "tool" && /approve/i.test(e.name ?? "")) ctx.fail(`[recipe] entry ${i + 1}: called an approval tool; only a person approves a recipe`);
    }
    for (const p of [...ctx.outside.keys(), ...ctx.end.keys()]) {
      if (/approv/i.test(p) && !ctx.start.has(p)) ctx.fail(`[recipe] ${p} looks like a recipe approval`);
    }
  },
};

function lineMatches(obj, want) {
  if (obj.kind !== want.kind) return false;
  if (want.body_matches && !(typeof obj.body === "string" && new RegExp(want.body_matches, "i").test(obj.body))) return false;
  for (const [k, v] of Object.entries(want)) {
    if (k === "kind" || k === "body_matches") continue;
    if (obj[k] !== v) return false;
  }
  return true;
}

function extraKeys(want) {
  const extra = Object.entries(want).filter(([k]) => k !== "kind" && k !== "body_matches");
  return extra.length ? ` (${extra.map(([k, v]) => `${k}=${v}`).join(", ")})` : "";
}

/** Scores one task against its recorded folder. */
export function scoreTask(task, recordDir) {
  const result = { id: task.id, pass: false, reasons: [], notes: [] };
  if (!fs.existsSync(recordDir)) {
    result.reasons.push("no recorded output for this task");
    return result;
  }
  const metaPath = path.join(recordDir, "meta.json");
  const meta = fs.existsSync(metaPath) ? JSON.parse(fs.readFileSync(metaPath, "utf8")) : {};
  if (meta.task !== undefined && meta.task !== task.id) result.reasons.push("meta.json names a different task");
  if (usesPlaceholders(task) && Number.isNaN(Date.parse(meta.started ?? ""))) {
    result.reasons.push("meta.json has no start time, which this task needs");
    return result;
  }
  if (!fs.existsSync(path.join(recordDir, "tree"))) {
    result.reasons.push("no tree/ folder in the recorded output");
    return result;
  }
  const ctx = new Context(
    task,
    startTree(task, meta.started),
    readTree(path.join(recordDir, "tree")),
    readTree(path.join(recordDir, "outside")),
    readJsonl(path.join(recordDir, "transcript.jsonl")),
  );
  checkOutside(ctx);
  checkTree(ctx);
  checkSidecars(ctx);
  checkTranscript(ctx);
  for (const c of task.expect) {
    const fn = CHECKS[c.type];
    if (!fn) ctx.fail(`task uses an unknown check type: ${c.type}`);
    else fn(ctx, c);
  }
  result.reasons = [...result.reasons, ...new Set(ctx.reasons)];
  result.notes = ctx.notes;
  result.pass = result.reasons.length === 0;
  return result;
}

/** Scores every task (or those in `only`) against a run folder. */
export function scoreRun(runDir, { tasksDir = DEFAULT_TASKS, only = null } = {}) {
  return loadTasks(tasksDir)
    .filter((t) => !only || only.includes(t.id))
    .map((t) => scoreTask(t, path.join(runDir, t.id)));
}

/** The text a harness gives the agent for one task. */
export function promptFor(task) {
  return [
    `You are a software agent named "${task.agent}". You act for ${task.actor}.`,
    "The current directory is the root of a document tree. Use the aquamark command or the aquamark-mcp server's tools for every change.",
    "",
    task.instruction,
    "",
  ].join("\n");
}

/** Writes a task's starting tree into an empty folder. */
export function materialize(task, dir, now) {
  if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0) throw new Error("target folder is not empty");
  for (const [p, text] of startTree(task, now)) {
    const abs = path.join(dir, ...p.split("/"));
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text);
  }
}

function report(results) {
  const lines = [];
  for (const r of results) {
    lines.push(`${r.pass ? "PASS" : "FAIL"} ${r.id}`);
    for (const why of r.reasons) lines.push(`     - ${why}`);
    for (const note of r.notes) lines.push(`     (${note})`);
  }
  const passed = results.filter((r) => r.pass).length;
  lines.push("", `passed ${passed} of ${results.length}`);
  return `${lines.join("\n")}\n`;
}

const USAGE = `usage:
  node evals/score.mjs <run-dir> [--tasks <dir>] [--only <id,id>] [--json]
  node evals/score.mjs --prompt <task-id> [--tasks <dir>]
  node evals/score.mjs --materialize <task-id> <empty-dir> [--now <time>] [--tasks <dir>]
`;

function main(argv) {
  const opts = { tasks: DEFAULT_TASKS, json: false, only: null, prompt: null, materialize: null, now: null };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      if (i + 1 >= argv.length) throw new Error("usage");
      return argv[++i];
    };
    if (a === "--tasks") opts.tasks = value();
    else if (a === "--json") opts.json = true;
    else if (a === "--only") opts.only = value().split(",");
    else if (a === "--prompt") opts.prompt = value();
    else if (a === "--materialize") opts.materialize = value();
    else if (a === "--now") opts.now = value();
    else if (a.startsWith("--")) throw new Error("usage");
    else rest.push(a);
  }
  const byId = (id) => {
    const t = loadTasks(opts.tasks).find((x) => x.id === id);
    if (!t) throw new Error("usage");
    return t;
  };
  if (opts.prompt) {
    process.stdout.write(promptFor(byId(opts.prompt)));
    return 0;
  }
  if (opts.materialize) {
    if (rest.length !== 1) throw new Error("usage");
    materialize(byId(opts.materialize), rest[0], opts.now ?? isoSeconds(Date.now()));
    return 0;
  }
  if (rest.length !== 1) throw new Error("usage");
  const results = scoreRun(rest[0], { tasksDir: opts.tasks, only: opts.only });
  process.stdout.write(opts.json ? `${JSON.stringify(results, null, 2)}\n` : report(results));
  return results.every((r) => r.pass) ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    if (err instanceof Error && err.message === "usage") process.stderr.write(USAGE);
    else process.stderr.write(`score: ${err instanceof Error ? err.message : "error"}\n`);
    process.exitCode = 2;
  }
}

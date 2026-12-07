// SPDX-License-Identifier: MIT
/**
 * The command layer: parse arguments with `node:util`'s `parseArgs`, call an
 * operation from `./ops`, print its result, and return the exit code:
 * 0 success, 1 problems found or operation refused, 2 usage error.
 *
 * Errors are printed as one line naming the error's code. They never carry
 * document text, comment bodies or names.
 */
import fs from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { AquaMarkError, SPEC_VERSION } from "@aquamark/core";
import * as ops from "./ops/index.js";
import { PACKAGE_VERSION, PROGRAM_NAME } from "./meta.generated.js";

/** Where the command reads and writes. Tests pass their own. */
export interface CliIo {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  readStdin: () => Promise<string>;
  cwd: string;
  env: Record<string, string | undefined>;
}

const OPTIONS = {
  root: { type: "string" },
  actor: { type: "string" },
  via: { type: "string" },
  json: { type: "boolean" },
  all: { type: "boolean" },
  quote: { type: "string" },
  occurrence: { type: "string" },
  body: { type: "string" },
  thread: { type: "string" },
  comment: { type: "string" },
  ttl: { type: "string" },
  claim: { type: "string" },
  with: { type: "string" },
  delete: { type: "boolean" },
  after: { type: "string" },
  before: { type: "string" },
  insert: { type: "string" },
  to: { type: "string" },
  from: { type: "string" },
  output: { type: "string" },
  at: { type: "string" },
  timeout: { type: "string" },
  "dry-run": { type: "boolean" },
  version: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

type Values = { -readonly [K in keyof typeof OPTIONS]?: (typeof OPTIONS)[K]["type"] extends "boolean" ? boolean : string };

const CRITICMARKUP: ReadonlySet<string> = new Set(ops.CRITICMARKUP_NAMES);

const COMMON = ["root", "actor", "via", "json", "help"];

interface Command {
  /** Options this command takes besides the common ones. */
  options: string[];
  /** `one` for a single document, `many` for one or more paths. */
  args: "one" | "many";
  /** True when the command takes a program after a bare `--`. */
  program?: boolean;
  run: (ctx: RunContext) => Promise<number>;
}

interface RunContext {
  ws: ops.Workspace;
  values: Values;
  /** Positional paths, relative to the root. */
  paths: string[];
  io: CliIo;
  actor: ops.ActorInput;
  /** `--output`, relative to the root, when given. */
  output?: string;
  /** The program and its arguments, after a bare `--`. */
  program: string[];
}

const USAGE = `Usage: ${PROGRAM_NAME} <command> [options]

  ${PROGRAM_NAME} --version
  ${PROGRAM_NAME} check <path>... [--json]
  ${PROGRAM_NAME} comments list <doc> [--all] [--json]
  ${PROGRAM_NAME} comments add <doc> --quote <text> [--occurrence <n>] --body <text> --actor <name> [--via <agent>]
  ${PROGRAM_NAME} comments reply <doc> --thread <token> --body <text> --actor <name> [--via <agent>]
  ${PROGRAM_NAME} comments resolve <doc> --thread <token> --actor <name> [--via <agent>]
  ${PROGRAM_NAME} comments reopen <doc> --thread <token> --actor <name> [--via <agent>]
  ${PROGRAM_NAME} comments claim <doc> --comment <id> [--ttl <seconds>] --actor <name> --via <agent>
  ${PROGRAM_NAME} comments release <doc> --claim <id> --actor <name> --via <agent>
  ${PROGRAM_NAME} suggest add <doc> --quote <text> --with <text> [--occurrence <n>] [--body <text>] --actor <name> [--via <agent>]
  ${PROGRAM_NAME} suggest add <doc> --quote <text> --delete [--occurrence <n>] [--body <text>] --actor <name> [--via <agent>]
  ${PROGRAM_NAME} suggest add <doc> (--after|--before) <text> --insert <text> [--occurrence <n>] [--body <text>] --actor <name> [--via <agent>]
  ${PROGRAM_NAME} suggest accept <doc> --thread <token> --actor <name> [--via <agent>]
  ${PROGRAM_NAME} suggest reject <doc> --thread <token> --actor <name> [--via <agent>]
  ${PROGRAM_NAME} repair <doc> --actor <name> [--json]
  ${PROGRAM_NAME} recipes list <path>... [--json]
  ${PROGRAM_NAME} recipes approve <doc> --actor <name>
  ${PROGRAM_NAME} recipes status <doc> [--json]
  ${PROGRAM_NAME} recipes due <path>... [--at <time>] [--json]
  ${PROGRAM_NAME} recipes run <path>... --actor <name> [--via <agent>] [--timeout <seconds>] [--dry-run] -- <program> [arguments]
  ${PROGRAM_NAME} convert <doc> --to criticmarkup [--output <file> --actor <name>]
  ${PROGRAM_NAME} convert <doc> --from criticmarkup [--output <file>] --actor <name> [--via <agent>]

Every command takes --root <dir> (default: the current directory; nothing
resolves outside it), --actor <name>, --via <agent> and --json. Writes refuse
without --actor. A body given as - is read from standard input.

check reports problems, which make it fail, and warnings, which do not: a
warning such as unguarded_marker means a marker that opens a line has no
guard. repair adds every missing guard to a document, changes nothing else,
and says how many it added.

Markers go only into Markdown: a write that would put one into a file whose
name ends in .mdx is refused with unsupported_document, and check reports
each marker found in such a file. No marker goes in front matter or inside a
tag.

comments claim (experimental, spec 8.4) appends an agent's claim on a
comment, reads the file back and prints the claim's id and "holder" when the
claim is the earliest live one, so the agent may answer, or "not_holder" when
another claim holds, so it must not. Both exit 0. --ttl is from 1 to 86400
seconds, 1800 by default. comments release ends a claim; only the actor that
made it may. Both need --via. A reply with --via is refused while another
actor holds a claim on a comment of the thread.

recipes due lists the approved recipes that are due (spec 9.5) and changes
nothing. recipes run runs each due, approved recipe with the program, started
directly with no shell in the root, and checks the tree when it ends: a run
that broke a limit of spec 9.3 is undone and recorded as failed. The runner
verifies and reverts inside the root only. It is not a sandbox, and it cannot
see what the program does outside the root. Call it from the operating
system's scheduler, for example every 15 minutes from a crontab line:
  */15 * * * * cd /path/to/tree && ${PROGRAM_NAME} recipes run . --actor "Your Name" -- /path/to/program

convert converts to or from CriticMarkup; "critic" is accepted as a short
form of "criticmarkup".

Exit codes: 0 success, 1 problems found, operation refused or a recipe run
failed, 2 usage error.
`;

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

function json(io: CliIo, value: unknown): void {
  io.stdout(JSON.stringify(value, null, 2) + "\n");
}

function occurrence(v: Values): number | undefined {
  if (v.occurrence === undefined) return undefined;
  if (!/^[1-9][0-9]*$/.test(v.occurrence)) throw new ops.UsageError("usage", "--occurrence takes a whole number from 1");
  return Number(v.occurrence);
}

async function bodyOf(ctx: RunContext): Promise<string | undefined> {
  const b = ctx.values.body;
  if (b !== "-") return b;
  return (await ctx.io.readStdin()).replace(/(?:\r?\n)+$/, "");
}

function actorLabel(a: { name: string; via?: string }): string {
  return a.via ? `${a.name} (via ${a.via})` : a.name;
}

function printWrite(ctx: RunContext, r: ops.WriteResult, text: string): number {
  if (ctx.values.json) json(ctx.io, r);
  else ctx.io.stdout(text + "\n");
  return 0;
}

const COMMANDS: Record<string, Command> = {
  check: {
    options: [],
    args: "many",
    async run({ ws, values, paths, io }) {
      const r = await ops.check(ws, { paths });
      if (values.json) json(io, r);
      else {
        const rows = [
          ...r.problems.map((p) => ({ ...p, warning: false })),
          ...r.warnings.map((w) => ({ ...w, warning: true })),
        ].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0)));
        for (const p of rows) {
          io.stdout(`${p.file}${p.line === null ? "" : `:${p.line}`}: ${p.warning ? "warning: " : ""}${p.code}${p.detail ? ` (${p.detail})` : ""}\n`);
        }
        const docs = `${r.documents} document${r.documents === 1 ? "" : "s"}`;
        const problems = r.problems.length === 0 ? "no problems" : plural(r.problems.length, "problem");
        const warnings = r.warnings.length === 0 ? "" : `, ${plural(r.warnings.length, "warning")}`;
        io.stderr(`${docs} checked, ${problems}${warnings}\n`);
      }
      // Warnings never fail a check: the files are valid.
      return r.problems.length === 0 ? 0 : 1;
    },
  },
  "comments list": {
    options: ["all"],
    args: "one",
    async run({ ws, values, paths, io }) {
      const r = await ops.listComments(ws, { doc: paths[0]!, all: values.all === true });
      if (values.json) {
        json(io, r);
        return 0;
      }
      for (const t of r.threads) {
        const decision = t.decision ? `  ${t.decision.kind}ed` : "";
        io.stdout(`${t.thread}  ${t.status}  ${t.state}  ${t.shape ?? "unknown"}${decision}\n`);
        if (t.text !== null && t.text !== "") io.stdout(`  on: ${t.text}\n`);
        if (t.suggestion) {
          if (t.suggestion.deleted !== "") io.stdout(`  old: ${t.suggestion.deleted}\n`);
          if (t.suggestion.inserted !== "") io.stdout(`  new: ${t.suggestion.inserted}\n`);
        }
        for (const c of t.comments) {
          io.stdout(`  - ${actorLabel(c.actor)}, ${c.ts}: ${c.body}\n`);
          if (c.holder) io.stdout(`    claimed by ${actorLabel(c.holder.actor)} until ${c.until ?? ""}\n`);
        }
      }
      if (r.skipped > 0) io.stderr(`${r.skipped} malformed line${r.skipped === 1 ? "" : "s"} skipped\n`);
      return 0;
    },
  },
  "comments add": {
    options: ["quote", "occurrence", "body"],
    args: "one",
    async run(ctx) {
      const body = await bodyOf(ctx);
      const r = await ops.addComment(ctx.ws, {
        doc: ctx.paths[0]!,
        quote: ctx.values.quote ?? "",
        occurrence: occurrence(ctx.values),
        body: body as string,
        actor: ctx.actor,
      });
      return printWrite(ctx, r, r.thread);
    },
  },
  "comments reply": {
    options: ["thread", "body"],
    args: "one",
    async run(ctx) {
      const body = await bodyOf(ctx);
      const r = await ops.replyComment(ctx.ws, { doc: ctx.paths[0]!, thread: ctx.values.thread ?? "", body: body as string, actor: ctx.actor });
      return printWrite(ctx, r, r.thread);
    },
  },
  "comments resolve": {
    options: ["thread"],
    args: "one",
    async run(ctx) {
      const r = await ops.resolveThread(ctx.ws, { doc: ctx.paths[0]!, thread: ctx.values.thread ?? "", actor: ctx.actor });
      return printWrite(ctx, r, `${r.thread} ${r.lines.length === 0 ? "already resolved" : "resolved"}`);
    },
  },
  "comments reopen": {
    options: ["thread"],
    args: "one",
    async run(ctx) {
      const r = await ops.reopenThread(ctx.ws, { doc: ctx.paths[0]!, thread: ctx.values.thread ?? "", actor: ctx.actor });
      return printWrite(ctx, r, `${r.thread} ${r.lines.length === 0 ? "already open" : "reopened"}`);
    },
  },
  "comments claim": {
    options: ["comment", "ttl"],
    args: "one",
    async run(ctx) {
      const v = ctx.values;
      if (v.ttl !== undefined && !/^[1-9][0-9]{0,5}$/.test(v.ttl)) throw new ops.UsageError("usage", "--ttl takes a whole number of seconds from 1 to 86400");
      const r = await ops.claimComment(ctx.ws, {
        doc: ctx.paths[0]!,
        comment: v.comment ?? "",
        ttl: v.ttl === undefined ? undefined : Number(v.ttl),
        actor: ctx.actor,
      });
      return printWrite(ctx, r, `${r.claim} ${r.holder ? "holder" : "not_holder"}`);
    },
  },
  "comments release": {
    options: ["claim"],
    args: "one",
    async run(ctx) {
      const r = await ops.releaseClaim(ctx.ws, { doc: ctx.paths[0]!, claim: ctx.values.claim ?? "", actor: ctx.actor });
      return printWrite(ctx, r, `${r.claim} ${r.released ? "released" : "already ended"}`);
    },
  },
  "suggest add": {
    options: ["quote", "with", "delete", "after", "before", "insert", "occurrence", "body"],
    args: "one",
    async run(ctx) {
      const v = ctx.values;
      const r = await ops.addSuggestion(ctx.ws, {
        doc: ctx.paths[0]!,
        quote: v.quote,
        with: v.with,
        delete: v.delete === true,
        after: v.after,
        before: v.before,
        insert: v.insert,
        occurrence: occurrence(v),
        body: await bodyOf(ctx),
        actor: ctx.actor,
      });
      return printWrite(ctx, r, r.thread);
    },
  },
  "suggest accept": {
    options: ["thread"],
    args: "one",
    async run(ctx) {
      const r = await ops.acceptSuggestion(ctx.ws, { doc: ctx.paths[0]!, thread: ctx.values.thread ?? "", actor: ctx.actor });
      return printWrite(ctx, r, `${r.thread} accepted`);
    },
  },
  "suggest reject": {
    options: ["thread"],
    args: "one",
    async run(ctx) {
      const r = await ops.rejectSuggestion(ctx.ws, { doc: ctx.paths[0]!, thread: ctx.values.thread ?? "", actor: ctx.actor });
      return printWrite(ctx, r, `${r.thread} rejected`);
    },
  },
  "recipes list": {
    options: [],
    args: "many",
    async run({ ws, values, paths, io }) {
      const r = await ops.listRecipes(ws, { paths });
      if (values.json) json(io, r);
      else for (const x of r.recipes) io.stdout(`${x.doc}:${x.line}  ${x.status}  ${x.summary ?? x.reason ?? ""}\n`);
      return 0;
    },
  },
  "recipes approve": {
    options: [],
    args: "one",
    async run(ctx) {
      const r = await ops.approveRecipe(ctx.ws, { doc: ctx.paths[0]!, actor: ctx.actor });
      if (ctx.values.json) json(ctx.io, r);
      else ctx.io.stdout(`approved ${r.hash}\n`);
      return 0;
    },
  },
  "recipes status": {
    options: [],
    args: "one",
    async run({ ws, values, paths, io }) {
      const r = await ops.recipeStatus(ws, { doc: paths[0]! });
      if (values.json) json(io, r);
      else io.stdout(`${r.status}\n`);
      return 0;
    },
  },
  repair: {
    options: [],
    args: "one",
    async run(ctx) {
      const r = await ops.repair(ctx.ws, { doc: ctx.paths[0]!, actor: ctx.actor });
      if (ctx.values.json) json(ctx.io, r);
      else ctx.io.stdout(r.guardsAdded === 0 ? "no guards missing\n" : `${plural(r.guardsAdded, "guard")} added\n`);
      return 0;
    },
  },
  "recipes due": {
    options: ["at"],
    args: "many",
    async run({ ws, values, paths, io }) {
      const r = await ops.dueRecipes(ws, { paths, at: values.at === undefined ? undefined : timeArg(values.at) });
      if (values.json) json(io, r);
      else {
        const due = r.recipes.filter((x) => x.due);
        for (const x of due) io.stdout(`${x.doc}:${x.line}  due  ${x.for}\n`);
        io.stderr(`${r.recipes.length} recipe${r.recipes.length === 1 ? "" : "s"}, ${due.length} due\n`);
      }
      return 0;
    },
  },
  "recipes run": {
    options: ["timeout", "dry-run"],
    args: "many",
    program: true,
    async run(ctx) {
      const controller = new AbortController();
      const stop = (): void => controller.abort();
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      let r: ops.RunResult;
      try {
        r = await ops.runRecipes(ctx.ws, {
          paths: ctx.paths,
          actor: ctx.actor,
          program: ctx.program,
          timeout: ops.parseTimeout(ctx.values.timeout),
          dryRun: ctx.values["dry-run"] === true,
          signal: controller.signal,
          env: ctx.io.env,
        });
      } finally {
        process.off("SIGINT", stop);
        process.off("SIGTERM", stop);
      }
      if (ctx.values.json) json(ctx.io, r);
      else {
        for (const x of r.runs) {
          if (x.outcome === null && !x.due) continue;
          const word = x.outcome ?? "would run";
          const why = x.violation ?? x.reason;
          const notify = x.outcome !== null && x.outcome !== "skipped" && x.notify.length > 0 ? `  notify ${x.notify.length}` : "";
          ctx.io.stdout(`${x.doc}:${x.line}  ${word}${why ? ` (${why})` : ""}${notify}\n`);
        }
        const ran = r.runs.filter((x) => x.outcome !== null && x.outcome !== "skipped").length;
        ctx.io.stderr(`${r.runs.length} recipe${r.runs.length === 1 ? "" : "s"}, ${ran} run, ${r.failed} failed${r.dryRun ? " (dry run: nothing ran)" : ""}\n`);
      }
      return r.failed > 0 ? 1 : 0;
    },
  },
  convert: {
    options: ["to", "from", "output"],
    args: "one",
    async run(ctx) {
      const v = ctx.values;
      if ((v.to === undefined) === (v.from === undefined)) throw new ops.UsageError("usage", "give --to criticmarkup or --from criticmarkup");
      if (!CRITICMARKUP.has(String(v.to ?? v.from))) throw new ops.UsageError("usage", "the only conversion is to or from criticmarkup");
      if (v.to !== undefined) {
        const r = await ops.convertToCritic(ctx.ws, { doc: ctx.paths[0]!, output: outputPath(ctx), actor: ctx.actor });
        if (v.json) json(ctx.io, r);
        else if (r.output === null) ctx.io.stdout(r.text);
        else ctx.io.stdout(`${r.output}\n`);
        const lost = Object.entries(r.lost).filter(([, n]) => n > 0);
        if (lost.length > 0 && !v.json) ctx.io.stderr(`not carried over: ${lost.map(([k, n]) => `${k} ${n}`).join(", ")}\n`);
        return 0;
      }
      const r = await ops.convertFromCritic(ctx.ws, { doc: ctx.paths[0]!, output: outputPath(ctx), actor: ctx.actor });
      if (v.json) json(ctx.io, r);
      else for (const t of r.threads) ctx.io.stdout(`${t.token}\n`);
      if (r.unclosed > 0 && !v.json) ctx.io.stderr(`${r.unclosed} unclosed construct${r.unclosed === 1 ? "" : "s"} left as text\n`);
      return 0;
    },
  },
};

/** An RFC 3339 time, with `Z` or an offset. */
function timeArg(value: string): Date {
  const t = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? Date.parse(value) : NaN;
  if (Number.isNaN(t)) throw new ops.UsageError("usage", "--at takes an RFC 3339 time such as 2026-12-07T09:00:00Z");
  return new Date(t);
}

/** `--output`, resolved like a positional path. */
function outputPath(ctx: RunContext): string | undefined {
  return ctx.output;
}

/** The real path of `p`, or of its nearest existing ancestor joined with the rest. */
async function realish(p: string): Promise<string> {
  const rest: string[] = [];
  let probe = p;
  for (;;) {
    try {
      return path.join(await fs.realpath(probe), ...rest.reverse());
    } catch {
      const parent = path.dirname(probe);
      if (parent === probe) return p;
      rest.push(path.basename(probe));
      probe = parent;
    }
  }
}

/** A path given on the command line, relative to the current directory, as a path relative to the root. */
async function toTree(root: string, cwd: string, p: string): Promise<string> {
  const real = await realish(path.resolve(cwd, p));
  const rel = path.relative(root, real);
  if (rel.startsWith("..") || path.isAbsolute(rel)) throw new AquaMarkError("outside", "a path is outside the tree root");
  return rel.split(path.sep).join("/");
}

function fail(io: CliIo, err: unknown, asJson: boolean): number {
  if (err instanceof AquaMarkError) {
    const usage = err instanceof ops.UsageError;
    io.stderr(`${PROGRAM_NAME}: ${err.message} [${err.code}]\n`);
    if (usage) io.stderr(`Run '${PROGRAM_NAME} --help' for usage.\n`);
    if (asJson) json(io, { error: { code: err.code, message: err.message } });
    return usage ? 2 : 1;
  }
  // Errors from elsewhere may quote what they were parsing: print only their class.
  const name = err instanceof Error ? err.name : "unknown";
  const code = typeof err === "object" && err !== null && "code" in err ? ` ${String((err as { code: unknown }).code)}` : "";
  io.stderr(`${PROGRAM_NAME}: internal error (${name}${code})\n`);
  if (asJson) json(io, { error: { code: "internal", message: "internal error" } });
  return 1;
}

function defaultIo(): CliIo {
  return {
    stdout: (t) => void process.stdout.write(t),
    stderr: (t) => void process.stderr.write(t),
    readStdin: async () => {
      const chunks: Buffer[] = [];
      for await (const c of process.stdin) chunks.push(c as Buffer);
      return Buffer.concat(chunks).toString("utf8");
    },
    cwd: process.cwd(),
    env: process.env,
  };
}

/**
 * Join every string option to the argument after it (`--thread X` becomes
 * `--thread=X`), so a value that starts with `-` is still a value: thread
 * tokens may start with `-`, and so may quoted text or `--body -`. Arguments
 * after a bare `--` are left alone.
 */
export function attachValues(argv: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === "--") {
      out.push(...argv.slice(i));
      break;
    }
    const name = arg.startsWith("--") && !arg.includes("=") ? arg.slice(2) : null;
    const option = name !== null ? (OPTIONS as Record<string, { type: string }>)[name] : undefined;
    if (option?.type === "string" && i + 1 < argv.length) {
      out.push(`${arg}=${argv[i + 1] as string}`);
      i++;
    } else out.push(arg);
  }
  return out;
}

/** Run the command with `argv` (without the program name) and return its exit code. */
export async function main(argv: string[], partial: Partial<CliIo> = {}): Promise<number> {
  const io: CliIo = { ...defaultIo(), ...partial };
  let parsed: { values: Values; positionals: string[] };
  // A bare `--` ends the options; for `recipes run`, what follows is the program.
  const attached = attachValues(argv);
  const dash = attached.indexOf("--");
  const program = dash < 0 ? [] : attached.slice(dash + 1);
  try {
    parsed = parseArgs({ args: dash < 0 ? attached : attached.slice(0, dash), options: OPTIONS, strict: true, allowPositionals: true }) as typeof parsed;
  } catch (err) {
    const code = typeof err === "object" && err !== null && "code" in err ? String((err as { code: unknown }).code) : "ERR_PARSE_ARGS";
    const option = err instanceof Error && code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" ? /'(-{1,2}[A-Za-z][A-Za-z-]*)'/.exec(err.message)?.[1] : undefined;
    io.stderr(`${PROGRAM_NAME}: ${option ? `unknown option ${option}` : "invalid arguments"} [${code}]\nRun '${PROGRAM_NAME} --help' for usage.\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.version) {
    io.stdout(`${PROGRAM_NAME} ${PACKAGE_VERSION} (format ${SPEC_VERSION})\n`);
    return 0;
  }
  if (values.help) {
    io.stdout(USAGE);
    return 0;
  }
  const [first, second] = positionals;
  if (first === undefined) {
    io.stderr(USAGE);
    return 2;
  }
  const grouped = first === "comments" || first === "suggest" || first === "recipes";
  const name = grouped ? `${first} ${second ?? ""}`.trim() : first;
  const command = COMMANDS[name];
  try {
    if (!command) throw new ops.UsageError("usage", grouped ? `unknown ${first} command` : "unknown command");
    const allowed = new Set([...COMMON, ...command.options]);
    const extra = Object.keys(values).filter((k) => !allowed.has(k));
    if (extra.length > 0) throw new ops.UsageError("usage", `${name} does not take --${extra.join(", --")}`);
    const args = positionals.slice(grouped ? 2 : 1);
    if (!command.program) args.push(...program);
    else if (program.length === 0) throw new ops.UsageError("usage", `${name} takes a program after --`);
    if (command.args === "one" && args.length !== 1) throw new ops.UsageError("usage", `${name} takes one document`);
    if (command.args === "many" && args.length === 0) throw new ops.UsageError("usage", `${name} takes at least one path`);

    const configDir = ops.configDir({ env: io.env });
    const ws = await ops.openWorkspace(path.resolve(io.cwd, values.root ?? "."), { configDir });
    const paths: string[] = [];
    for (const a of args) paths.push(await toTree(ws.root, io.cwd, a));
    const ctx: RunContext = {
      ws,
      values,
      paths,
      io,
      actor: { name: values.actor ?? null, via: values.via ?? null },
      program: command.program ? program : [],
    };
    if (values.output !== undefined) ctx.output = await toTree(ws.root, io.cwd, values.output);
    return await command.run(ctx);
  } catch (err) {
    return fail(io, err, values.json === true);
  }
}

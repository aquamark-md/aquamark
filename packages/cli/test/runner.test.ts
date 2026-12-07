// SPDX-License-Identifier: MIT
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as ops from "../src/ops/index.js";
import { run, sandbox, type Sandbox } from "./helpers.js";

/** Words that appear only in the documents and the instructions, so a leak is easy to spot. */
const SECRET = "Quillon harbour ledger";
const INSTRUCTIONS = "Tally the zephyr counts in Open items.";
const recipeBlock = (extra = ""): string => `\`\`\`mica-recipe\nevery: day\nby: hourly\n${extra}---\n${INSTRUCTIONS}\n\`\`\`\n`;
const standup = (extra = ""): string => `# Standup\n\n${recipeBlock(extra)}\n## Open items\n\n${SECRET}: none.\n`;

const PROGRAMS: Record<string, string> = {
  // Records what it was given, outside the tree, then edits the document.
  obey: `
import fs from "node:fs";
let input = "";
for await (const c of process.stdin) input += c;
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith("AQUAMARK_") && k !== "AQUAMARK_CONFIG_DIR"));
fs.writeFileSync(process.argv[2], JSON.stringify({ input, env, cwd: process.cwd() }));
const doc = process.env.AQUAMARK_DOCUMENT;
fs.writeFileSync(doc, fs.readFileSync(doc, "utf8").replace(": none.", ": two items."));
`,
  idle: ``,
  outside: `
import fs from "node:fs";
fs.writeFileSync("ops/Plan.md", fs.readFileSync("ops/Plan.md", "utf8") + "More.\\n");
`,
  outsideTree: `
import fs from "node:fs";
fs.writeFileSync("Elsewhere.md", "New.\\n");
`,
  createFour: `
import fs from "node:fs";
for (const n of ["a", "b", "c", "d"]) fs.writeFileSync("ops/" + n + ".md", n + "\\n");
`,
  createOne: `
import fs from "node:fs";
fs.writeFileSync("ops/new.md", "New.\\n");
`,
  remove: `
import fs from "node:fs";
fs.unlinkSync("ops/Plan.md");
`,
  rename: `
import fs from "node:fs";
fs.renameSync("ops/Plan.md", "ops/Plan-old.md");
`,
  recipe: `
import fs from "node:fs";
const doc = process.env.AQUAMARK_DOCUMENT;
fs.writeFileSync(doc, fs.readFileSync(doc, "utf8").replace("by: hourly", "by: 09:00"));
`,
  rewriteComments: `
import fs from "node:fs";
const dir = "ops/.mica/k3J9qzPl2Xa1/comments/comments.jsonl";
fs.writeFileSync(dir, fs.readFileSync(dir, "utf8").replace("Still open?", "Closed."));
`,
  appendComments: `
import fs from "node:fs";
const dir = "ops/.mica/k3J9qzPl2Xa1/comments/comments.jsonl";
fs.appendFileSync(dir, fs.readFileSync(dir, "utf8").replace("Hc81KxwQ0pZr", "Jd92LywR1qAs"));
`,
  directEdit: `
import fs from "node:fs";
const doc = process.env.AQUAMARK_DOCUMENT;
fs.writeFileSync(doc, fs.readFileSync(doc, "utf8").replace("none", "two"));
`,
  suggest: `
import fs from "node:fs";
const doc = process.env.AQUAMARK_DOCUMENT;
const t = "Ab12Cd34Ef";
fs.writeFileSync(doc, fs.readFileSync(doc, "utf8").replace("none", "<!--mica:s-:" + t + "-->none<!--/mica:s:" + t + "--><!--mica:s+:" + t + "-->two<!--/mica:s:" + t + "-->"));
`,
  hang: `
import fs from "node:fs";
const doc = process.env.AQUAMARK_DOCUMENT;
fs.writeFileSync(doc, fs.readFileSync(doc, "utf8").replace("none", "half"));
setInterval(() => {}, 1000);
`,
  crash: `
import fs from "node:fs";
const doc = process.env.AQUAMARK_DOCUMENT;
fs.writeFileSync(doc, fs.readFileSync(doc, "utf8").replace("none", "half"));
process.exit(3);
`,
  approve: `
import fs from "node:fs";
fs.appendFileSync(process.env.AQUAMARK_CONFIG_DIR + "/approvals.jsonl", "{}\\n");
`,
  noisy: `
console.log("${SECRET}");
console.error("${SECRET}");
`,
};

const MANIFEST = JSON.stringify({ aquamark: "0.1", key: "k3J9qzPl2Xa1", document: "Standup.md" }) + "\n";
const LINE =
  '{"id":"Hc81KxwQ0pZr","thread":"q7Lw2RtY9pXa","kind":"comment","ts":"2026-05-02T09:14:00Z","actor":{"name":"Ines Okafor"},"body":"Still open?"}\n';

let sb: Sandbox;
let progs: string;
beforeEach(() => {
  progs = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "aquamark-programs-")));
  for (const [name, text] of Object.entries(PROGRAMS)) fs.writeFileSync(path.join(progs, `${name}.mjs`), text);
});
afterEach(() => {
  sb?.cleanup();
  fs.rmSync(progs, { recursive: true, force: true });
});

const program = (name: string, ...args: string[]): string[] => ["--", process.execPath, path.join(progs, `${name}.mjs`), ...args];

/** Record an approval of the document's current recipe, dated in the past so the recipe is due. */
async function approve(doc = "ops/Standup.md", ts = "2026-01-01T00:00:00.000Z"): Promise<string> {
  const ws = await ops.openWorkspace(sb.root, { configDir: sb.config });
  const info = await ops.recipeStatus(ws, { doc });
  fs.mkdirSync(sb.config, { recursive: true });
  fs.appendFileSync(path.join(sb.config, "approvals.jsonl"), JSON.stringify({ root: sb.root, document: doc, hash: info.hash, actor: { name: "Marta Silva" }, ts }) + "\n");
  return info.hash!;
}

const runs = (): ops.RunRecord[] => {
  const file = path.join(sb.config, "runs.jsonl");
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l) as ops.RunRecord);
};

async function runRecipe(name: string, extra: string[] = [], ...args: string[]): Promise<{ code: number; result: ops.RunResult; stderr: string }> {
  const r = await run(sb, ["recipes", "run", ".", "--actor", "Marta Silva", "--via", "status-helper", "--json", ...extra, ...program(name, ...args)]);
  return { code: r.code, result: JSON.parse(r.stdout) as ops.RunResult, stderr: r.stderr };
}

/** Run a program that breaks a limit, and check the run failed, was undone byte for byte, and was recorded. */
async function expectFailure(name: string, violation: string, extra: string[] = []): Promise<ops.RunEntry> {
  await approve();
  const before = sb.files();
  const { code, result } = await runRecipe(name, extra);
  expect(code).toBe(1);
  expect(result.failed).toBe(1);
  const entry = result.runs[0]!;
  expect(entry).toMatchObject({ outcome: "failed", violation, recorded: true, unrestored: 0 });
  expect(sb.files()).toEqual(before);
  expect(runs()).toHaveLength(1);
  expect(runs()[0]).toMatchObject({ outcome: "failed", violation });
  return entry;
}

const leaks = (text: string): boolean => text.includes("Quillon") || text.includes("zephyr");

describe("recipes run", () => {
  it("runs a due, approved recipe with a program that obeys, and records it", async () => {
    sb = sandbox({ "ops/Standup.md": standup("notify: me\n"), "ops/Plan.md": "# Plan\n" });
    const hash = await approve();
    const seen = path.join(progs, "seen.json");
    const { code, result, stderr } = await runRecipe("obey", [], seen);
    expect(code).toBe(0);
    expect(result.runs).toHaveLength(1);
    const entry = result.runs[0]!;
    expect(entry).toMatchObject({ doc: "ops/Standup.md", outcome: "done", violation: null, changed: 1, created: 0, notify: ["me"], exit: 0, recorded: true });
    expect(sb.read("ops/Standup.md")).toContain(": two items.");

    // What the program was given.
    const given = JSON.parse(fs.readFileSync(seen, "utf8")) as { input: string; env: Record<string, string>; cwd: string };
    expect(fs.realpathSync(given.cwd)).toBe(sb.root);
    expect(given.env).toMatchObject({
      AQUAMARK_ROOT: sb.root,
      AQUAMARK_DOCUMENT: "ops/Standup.md",
      AQUAMARK_SCOPE: "doc",
      AQUAMARK_CHANGES: "edit",
      AQUAMARK_MAX_CREATED: "0",
      AQUAMARK_ACTOR: "Marta Silva",
      AQUAMARK_VIA: "status-helper",
      AQUAMARK_DUE: entry.for,
    });
    expect(given.input.startsWith(ops.preamble({ scope: "doc", changes: "edit" }))).toBe(true);
    expect(given.input.endsWith(`${INSTRUCTIONS}\n`)).toBe(true);

    // The run line: names, counts and classes, never text or addresses.
    const lines = runs();
    expect(lines).toEqual([
      {
        root: sb.root,
        document: "ops/Standup.md",
        hash,
        for: entry.for,
        start: entry.start,
        end: entry.end,
        outcome: "done",
        actor: { name: "Marta Silva", via: "status-helper" },
        changed: 1,
        created: 0,
        exit: 0,
        signal: null,
      },
    ]);
    const raw = fs.readFileSync(path.join(sb.config, "runs.jsonl"), "utf8");
    expect(leaks(raw) || leaks(stderr)).toBe(false);
    // The lock is gone, and the recipe is not due again until its next time.
    expect(fs.readdirSync(path.join(sb.config, "locks"))).toEqual([]);
    const again = await runRecipe("obey", [], seen);
    expect(again.result.runs[0]).toMatchObject({ outcome: null, due: false });
    expect(runs()).toHaveLength(1);
  });

  it("records nothing_to_change for a program that changes nothing, and never shows the program's output", async () => {
    sb = sandbox({ "ops/Standup.md": standup() });
    await approve();
    const r = await run(sb, ["recipes", "run", "ops", "--actor", "Marta Silva", ...program("noisy")]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("ops/Standup.md:3  nothing_to_change\n");
    expect(leaks(r.stdout) || leaks(r.stderr)).toBe(false);
    expect(runs()[0]).toMatchObject({ outcome: "nothing_to_change", changed: 0, created: 0 });
  });

  it("undoes a run that changes another document under scope doc", async () => {
    sb = sandbox({ "ops/Standup.md": standup(), "ops/Plan.md": "# Plan\n" });
    expect((await expectFailure("outside", "outside_scope")).path).toBe("ops/Plan.md");
  });

  it("undoes a run that creates a document outside the scope folders", async () => {
    sb = sandbox({ "ops/Standup.md": standup("scope: folder\n"), "ops/Plan.md": "# Plan\n" });
    expect((await expectFailure("outsideTree", "outside_scope")).path).toBe("Elsewhere.md");
  });

  it("undoes a run that creates a document under scope doc", async () => {
    sb = sandbox({ "ops/Standup.md": standup(), "ops/Plan.md": "# Plan\n" });
    await expectFailure("createOne", "outside_scope");
  });

  it("allows three created documents under scope folder and undoes a fourth", async () => {
    sb = sandbox({ "ops/Standup.md": standup("scope: folder\n"), "ops/Plan.md": "# Plan\n" });
    const entry = await expectFailure("createFour", "create_limit");
    expect(entry).toMatchObject({ path: "ops/d.md", created: 4 });
  });

  it("undoes a run that deletes a document", async () => {
    sb = sandbox({ "ops/Standup.md": standup("scope: folder\n"), "ops/Plan.md": "# Plan\n" });
    await expectFailure("remove", "forbidden_action");
  });

  it("undoes a run that renames a document", async () => {
    sb = sandbox({ "ops/Standup.md": standup("scope: folder\n"), "ops/Plan.md": "# Plan\n" });
    await expectFailure("rename", "forbidden_action");
  });

  it("undoes a run that changes the recipe block", async () => {
    sb = sandbox({ "ops/Standup.md": standup() });
    await expectFailure("recipe", "recipe_change");
  });

  it("undoes a run that rewrites a comment file instead of appending, and allows appending", async () => {
    const files = { "ops/Standup.md": standup(), "ops/.mica/k3J9qzPl2Xa1/manifest.json": MANIFEST, "ops/.mica/k3J9qzPl2Xa1/comments/comments.jsonl": LINE };
    sb = sandbox(files);
    await expectFailure("rewriteComments", "sidecar_rewritten");
    sb.cleanup();
    sb = sandbox(files);
    await approve();
    const { code, result } = await runRecipe("appendComments");
    expect(code).toBe(0);
    expect(result.runs[0]).toMatchObject({ outcome: "done", changed: 1 });
  });

  it("under changes: suggest, undoes a direct edit and keeps an edit written as a suggestion", async () => {
    sb = sandbox({ "ops/Standup.md": standup("changes: suggest\n") });
    await expectFailure("directEdit", "direct_edit_in_suggest_mode");
    sb.cleanup();
    sb = sandbox({ "ops/Standup.md": standup("changes: suggest\n") });
    await approve();
    const { code, result } = await runRecipe("suggest");
    expect(code).toBe(0);
    expect(result.runs[0]).toMatchObject({ outcome: "done" });
    expect(sb.read("ops/Standup.md")).toContain("<!--mica:s+:Ab12Cd34Ef-->two");
  });

  it("stops a program at its timeout, kills it and undoes what it did", async () => {
    sb = sandbox({ "ops/Standup.md": standup() });
    const entry = await expectFailure("hang", "timeout", ["--timeout", "1"]);
    expect(entry.signal).toBe("SIGTERM");
  }, 15_000);

  it("undoes the run of a program that exits with an error", async () => {
    sb = sandbox({ "ops/Standup.md": standup() });
    expect((await expectFailure("crash", "program_error")).exit).toBe(3);
  });

  it("undoes a program's change to the approvals file", async () => {
    sb = sandbox({ "ops/Standup.md": standup() });
    await approve();
    const approvals = fs.readFileSync(path.join(sb.config, "approvals.jsonl"), "utf8");
    const { code, result } = await runRecipe("approve");
    expect(code).toBe(1);
    expect(result.runs[0]).toMatchObject({ outcome: "failed", violation: "approvals_changed" });
    expect(fs.readFileSync(path.join(sb.config, "approvals.jsonl"), "utf8")).toBe(approvals);
  });

  it("fails a run whose program cannot be started", async () => {
    sb = sandbox({ "ops/Standup.md": standup() });
    await approve();
    const r = await run(sb, ["recipes", "run", ".", "--actor", "Marta Silva", "--json", "--", path.join(progs, "missing-program")]);
    expect(r.code).toBe(1);
    expect((JSON.parse(r.stdout) as ops.RunResult).runs[0]).toMatchObject({ outcome: "failed", violation: "not_started" });
  });

  it("skips a recipe another runner holds the lock for, and takes over a stale lock", async () => {
    sb = sandbox({ "ops/Standup.md": standup() });
    await approve();
    // Run once with a dry run to learn nothing is locked, then plant a live lock.
    const locks = path.join(sb.config, "locks");
    fs.mkdirSync(locks, { recursive: true });
    const live = { pid: process.pid, start: new Date().toISOString(), expires: new Date(Date.now() + 3_600_000).toISOString() };
    const before = sb.files();
    // The lock's name is not part of the interface: plant it by holding the only lock a run would take.
    const first = await runRecipe("idle", ["--dry-run"]);
    expect(first.result.runs[0]).toMatchObject({ outcome: null, due: true, recorded: false });
    const name = await lockName();
    fs.writeFileSync(path.join(locks, name), JSON.stringify(live));
    const locked = await runRecipe("obey", [], path.join(progs, "seen.json"));
    expect(locked.code).toBe(0);
    expect(locked.result.runs[0]).toMatchObject({ outcome: "skipped", reason: "locked", recorded: true });
    expect(sb.files()).toEqual(before);
    expect(runs()).toEqual([expect.objectContaining({ outcome: "skipped", reason: "locked" })]);

    // A skipped run does not count: once the lock is stale, the recipe still runs.
    fs.writeFileSync(path.join(locks, name), JSON.stringify({ pid: 2 ** 22 + 7, start: "2026-01-01T00:00:00.000Z", expires: "2026-01-01T00:11:00.000Z" }));
    const taken = await runRecipe("obey", [], path.join(progs, "seen.json"));
    expect(taken.result.runs[0]).toMatchObject({ outcome: "done" });
    expect(fs.readdirSync(locks)).toEqual([]);
  });

  it("skips recipes that are not approved or changed since approval, without recording them", async () => {
    sb = sandbox({ "ops/Standup.md": standup(), "ops/Other.md": standup().replace("Standup", "Other") });
    await approve("ops/Other.md");
    sb.write("ops/Other.md", standup().replace("hourly", "12:00"));
    const { code, result } = await runRecipe("obey", [], path.join(progs, "seen.json"));
    expect(code).toBe(0);
    expect(result.runs.map((r) => [r.doc, r.outcome, r.reason])).toEqual([
      ["ops/Other.md", "skipped", "changed"],
      ["ops/Standup.md", "skipped", "not_approved"],
    ]);
    expect(runs()).toEqual([]);
  });

  it("runs nothing and records nothing on a dry run", async () => {
    sb = sandbox({ "ops/Standup.md": standup() });
    await approve();
    const before = sb.files();
    const r = await run(sb, ["recipes", "run", ".", "--actor", "Marta Silva", "--dry-run", ...program("obey", path.join(progs, "seen.json"))]);
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("ops/Standup.md:3  would run\n");
    expect(sb.files()).toEqual(before);
    expect(runs()).toEqual([]);
    expect(fs.existsSync(path.join(progs, "seen.json"))).toBe(false);
  });

  it("refuses without a program, without an actor, or with a bad timeout", async () => {
    sb = sandbox({ "ops/Standup.md": standup() });
    expect((await run(sb, ["recipes", "run", ".", "--actor", "Marta Silva"])).code).toBe(2);
    expect((await run(sb, ["recipes", "run", ".", ...program("idle")])).code).toBe(2);
    expect((await run(sb, ["recipes", "run", ".", "--actor", "Marta Silva", "--timeout", "0", ...program("idle")])).code).toBe(2);
  });
});

/** The name of the one lock a run of the sandbox's recipe takes: found by watching a run of a program that waits. */
async function lockName(): Promise<string> {
  const hold = path.join(progs, "hold.mjs");
  fs.writeFileSync(hold, `import fs from "node:fs";\nfs.writeFileSync(process.argv[2], fs.readdirSync(process.argv[3]).join("\\n"));\n`);
  const out = path.join(progs, "lock-name.txt");
  const r = await run(sb, ["recipes", "run", ".", "--actor", "Marta Silva", "--", process.execPath, hold, out, path.join(sb.config, "locks")]);
  expect(r.code).toBe(0);
  // That run counted: forget it so the recipe is due again.
  fs.rmSync(path.join(sb.config, "runs.jsonl"));
  return fs.readFileSync(out, "utf8").trim();
}

describe("recipes due", () => {
  it("lists what is due at a given time and changes nothing", async () => {
    sb = sandbox({ "ops/Standup.md": standup().replace("hourly", "09:00\ntimezone: Asia/Tokyo"), "ops/Plain.md": "# Plain\n" });
    await approve("ops/Standup.md", "2026-03-01T00:30:00.000Z");
    const before = sb.files();
    const early = await run(sb, ["recipes", "due", ".", "--at", "2026-03-01T23:59:00Z"]);
    expect(early.stdout).toBe("");
    expect(early.stderr).toBe("1 recipe, 0 due\n");
    const r = await run(sb, ["recipes", "due", ".", "--at", "2026-03-02T09:30:00+09:00", "--json"]);
    expect(r.code).toBe(0);
    const due = JSON.parse(r.stdout) as ops.DueResult;
    expect(due.at).toBe("2026-03-02T00:30:00.000Z");
    expect(due.recipes).toEqual([
      expect.objectContaining({ doc: "ops/Standup.md", status: "approved", due: true, for: "2026-03-02T00:00:00.000Z", next: "2026-03-03T00:00:00.000Z", lastRun: null, reason: null }),
    ]);
    const text = await run(sb, ["recipes", "due", ".", "--at", "2026-03-02T09:30:00+09:00"]);
    expect(text.stdout).toBe("ops/Standup.md:3  due  2026-03-02T00:00:00.000Z\n");
    expect(sb.files()).toEqual(before);
    expect(fs.existsSync(path.join(sb.config, "runs.jsonl"))).toBe(false);
    expect((await run(sb, ["recipes", "due", ".", "--at", "tomorrow"])).code).toBe(2);
  });

  it("gives the reason a recipe cannot be due", async () => {
    sb = sandbox({ "ops/Standup.md": standup(), "ops/Broken.md": "```mica-recipe\nevery: soon\n---\nx\n```\n" });
    const r = JSON.parse((await run(sb, ["recipes", "due", ".", "--json"])).stdout) as ops.DueResult;
    expect(r.recipes.map((x) => [x.doc, x.due, x.reason])).toEqual([
      ["ops/Broken.md", false, "invalid"],
      ["ops/Standup.md", false, "not_approved"],
    ]);
  });
});

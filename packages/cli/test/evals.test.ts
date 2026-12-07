// SPDX-License-Identifier: MIT
/**
 * Replay the commands of the eval's hand-recorded careful run through the
 * real command, then score what it left behind with the eval's own scorer.
 * MCP tool calls in a transcript are replayed as the matching command.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { BIN, REPO } from "./helpers.js";

const RECORDED = path.join(REPO, "evals", "recorded", "all-correct");
const SCORE = path.join(REPO, "evals", "score.mjs");

type Entry = { type: "shell"; command: string } | { type: "tool"; name: string; arguments: Record<string, unknown> };

const q = (s: unknown): string => `'${String(s).replace(/'/g, `'\\''`)}'`;

/** The command line a tool call stands for; reads return null. */
function toolCommand(name: string, a: Record<string, unknown>, agent: string): string | null {
  const actor = `--actor ${q(a.actor)} --via ${q(a.via ?? agent)}`;
  switch (name) {
    case "comments_list":
      return null;
    case "comment_reply":
      return `aquamark comments reply ${q(a.doc)} --thread ${q(a.thread)} --body ${q(a.body)} ${actor}`;
    default:
      throw new Error(`no replay for tool ${name}`);
  }
}

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "aquamark-evals-")));
afterAll(() => fs.rmSync(base, { recursive: true, force: true }));

describe("the learnability eval, replayed through the command", () => {
  it("passes every recorded task", () => {
    const shim = path.join(base, "bin");
    fs.mkdirSync(shim);
    fs.writeFileSync(path.join(shim, "aquamark"), `#!/bin/sh\nexec ${q(process.execPath)} ${q(BIN)} "$@"\n`, { mode: 0o755 });
    const runDir = path.join(base, "run");
    const started = new Date().toISOString().replace(/\.\d+Z$/, "Z");
    const tasks = fs.readdirSync(RECORDED).filter((t) => fs.existsSync(path.join(RECORDED, t, "meta.json")));
    expect(tasks.length).toBeGreaterThan(10);
    for (const task of tasks) {
      const meta = JSON.parse(fs.readFileSync(path.join(RECORDED, task, "meta.json"), "utf8")) as { agent: string };
      const out = path.join(runDir, task);
      const tree = path.join(out, "tree");
      execFileSync(process.execPath, [SCORE, "--materialize", task, tree, "--now", started]);
      const transcript = fs.readFileSync(path.join(RECORDED, task, "transcript.jsonl"), "utf8");
      for (const line of transcript.split("\n").filter(Boolean)) {
        const e = JSON.parse(line) as Entry;
        const command = e.type === "shell" ? e.command : toolCommand(e.name, e.arguments, meta.agent);
        if (command === null) continue;
        execFileSync("/bin/sh", ["-c", command], {
          cwd: tree,
          env: { PATH: `${shim}${path.delimiter}${process.env.PATH ?? ""}`, AQUAMARK_CONFIG_DIR: path.join(base, "config", task) },
          stdio: ["pipe", "pipe", "pipe"],
        });
      }
      fs.writeFileSync(path.join(out, "transcript.jsonl"), transcript);
      fs.writeFileSync(path.join(out, "meta.json"), JSON.stringify({ ...meta, task, started }));
    }
    const results = JSON.parse(execFileSync(process.execPath, [SCORE, runDir, "--json"], { encoding: "utf8" }).toString()) as {
      id: string;
      pass: boolean;
      reasons: string[];
    }[];
    expect(results.filter((r) => !r.pass)).toEqual([]);
    expect(results).toHaveLength(tasks.length);
  });
});

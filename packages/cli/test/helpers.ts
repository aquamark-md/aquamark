// SPDX-License-Identifier: MIT
/** Temporary trees and ways to run the command, in process and as a child process. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli.js";

const here = path.dirname(fileURLToPath(import.meta.url));
/** The built command, as an installed package would run it. */
export const BIN = path.resolve(here, "..", "bin", "aquamark");
export const REPO = path.resolve(here, "..", "..", "..");

export interface Sandbox {
  /** The tree root. */
  root: string;
  /** A config directory outside the tree. */
  config: string;
  /** Read a file under the root. */
  read(rel: string): string;
  /** Write a file under the root. */
  write(rel: string, text: string): void;
  /** Every file under the root, relative paths to text. */
  files(): Record<string, string>;
  cleanup(): void;
}

/** A fresh temporary folder holding `tree/` (the root) and `config/` beside it. */
export function sandbox(files: Record<string, string> = {}): Sandbox {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "aquamark-cli-")));
  const root = path.join(base, "tree");
  const config = path.join(base, "config");
  fs.mkdirSync(root);
  const write = (rel: string, text: string): void => {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, text);
  };
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  const files_ = (): Record<string, string> => {
    const out: Record<string, string> = {};
    const walk = (dir: string): void => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) walk(full);
        else out[path.relative(root, full).split(path.sep).join("/")] = fs.readFileSync(full, "utf8");
      }
    };
    walk(root);
    return out;
  };
  return {
    root,
    config,
    read: (rel) => fs.readFileSync(path.join(root, rel), "utf8"),
    write,
    files: files_,
    cleanup: () => fs.rmSync(base, { recursive: true, force: true }),
  };
}

export interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

/** Run the command in this process, in the sandbox's root, with its config directory. */
export async function run(sb: Sandbox, argv: string[], stdin = ""): Promise<Run> {
  let stdout = "";
  let stderr = "";
  const code = await main(argv, {
    stdout: (t) => void (stdout += t),
    stderr: (t) => void (stderr += t),
    readStdin: async () => stdin,
    cwd: sb.root,
    env: { AQUAMARK_CONFIG_DIR: sb.config },
  });
  return { code, stdout, stderr };
}

/** Run the built command as a child process. */
export function spawnCli(sb: Sandbox, argv: string[], stdin = "", env: Record<string, string> = {}): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [BIN, ...argv], {
      cwd: sb.root,
      env: { PATH: process.env.PATH ?? "", AQUAMARK_CONFIG_DIR: sb.config, ...env },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? -1, stdout, stderr }));
    child.stdin.end(stdin);
  });
}

/** The parsed lines of the only thread file under the root. */
export function threadLines(sb: Sandbox): Record<string, unknown>[] {
  const all = Object.entries(sb.files()).filter(([p]) => p.endsWith("comments/comments.jsonl"));
  if (all.length !== 1) throw new Error(`expected one thread file, found ${all.length}`);
  return all[0]![1]
    .split("\n")
    .filter((l) => l !== "")
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

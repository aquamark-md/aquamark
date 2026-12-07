// SPDX-License-Identifier: MIT
/**
 * The independence test for the MCP server. It runs in a clean container with
 * nothing but Node and a folder of packed archives: the three packages and
 * every production dependency of the server. It installs them into an empty
 * folder with no network, starts the installed `aquamark-mcp` on a tree, and
 * drives a session over stdio with plain JSON-RPC lines:
 *
 *   initialize, tools/list, comment_add, comments_list, and an argument the
 *   tool does not know, which must be refused.
 *
 * Usage: node mcp.mjs <folder holding the packed .tgz files>
 * Output names steps and counts only, never document text.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const packs = path.resolve(process.argv[2] ?? "/packs");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "independence-mcp-"));
const install = path.join(work, "install");
const tree = path.join(work, "tree");
const config = path.join(work, "config");
fs.mkdirSync(install);
fs.mkdirSync(tree);
fs.mkdirSync(config);

let failures = 0;
function step(name, ok) {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) failures++;
}

const TOOLS = [
  "check",
  "repair",
  "comments_list",
  "comment_add",
  "comment_reply",
  "comment_resolve",
  "comment_reopen",
  "comment_claim",
  "comment_release",
  "suggestion_add",
  "suggestion_accept",
  "suggestion_reject",
  "recipes_list",
  "recipe_status",
  "recipes_due",
  "convert",
];

// Install every archive in the folder, with no network and no cache.
const tgz = fs.readdirSync(packs).filter((f) => f.endsWith(".tgz"));
if (!["core", "cli", "mcp"].every((part) => tgz.some((f) => f.includes(`-${part}-`)))) {
  console.log("FAIL packs: core, cli and mcp tarballs are required");
  process.exit(1);
}
fs.writeFileSync(path.join(install, "package.json"), JSON.stringify({ name: "independence-mcp", private: true }));
execFileSync(
  "npm",
  ["install", "--offline", "--omit=dev", "--no-audit", "--no-fund", "--loglevel=error", "--cache", path.join(work, "cache"), ...tgz.map((f) => path.join(packs, f))],
  { cwd: install, stdio: ["ignore", "ignore", "inherit"] },
);
const bin = path.join(install, "node_modules", ".bin", "aquamark-mcp");
step(`install the server and its dependencies from ${tgz.length} packs only`, fs.existsSync(bin));

const PLAN = "# Spring plan\n\nThe launch moves to the second week of May.\n\nWe ship the beta to ten teams.\n";
fs.writeFileSync(path.join(tree, "Plan.md"), PLAN);

// Start the server and speak to it one request at a time.
const child = spawn(bin, ["--root", tree], { env: { ...process.env, AQUAMARK_CONFIG_DIR: config }, stdio: ["pipe", "pipe", "pipe"] });
let stderr = "";
child.stderr.on("data", (d) => (stderr += d.toString("utf8")));
const exited = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
const waiting = new Map();
let buffer = "";
let stray = 0;
child.stdout.on("data", (d) => {
  buffer += d.toString("utf8");
  for (let nl = buffer.indexOf("\n"); nl >= 0; nl = buffer.indexOf("\n")) {
    const line = buffer.slice(0, nl).trim();
    buffer = buffer.slice(nl + 1);
    if (line === "") continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      stray++;
      continue;
    }
    const w = waiting.get(msg.id);
    if (w) {
      waiting.delete(msg.id);
      w(msg);
    }
  }
});
let nextId = 1;
function request(method, params) {
  const id = nextId++;
  const reply = new Promise((resolve) => {
    waiting.set(id, resolve);
    setTimeout(() => {
      if (waiting.delete(id)) resolve(null);
    }, 20_000).unref();
  });
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  return reply;
}
const notify = (method) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method }) + "\n");

/** A tool result's data: the JSON inside its untrusted-data element. */
function data(reply) {
  const block = reply?.result?.content?.find((c) => c.type === "text" && c.text.startsWith("<untrusted-data>"));
  if (!block) return null;
  return JSON.parse(block.text.slice("<untrusted-data>".length, block.text.lastIndexOf("</untrusted-data>")));
}

const init = await request("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "session-agent", version: "1.0.0" },
});
step(
  "initialize names the server and says file content is untrusted",
  init?.result?.serverInfo?.name === "aquamark" && /untrusted data/.test(init?.result?.instructions ?? ""),
);
notify("notifications/initialized");

const listed = await request("tools/list", {});
const tools = listed?.result?.tools ?? [];
step(`tools/list offers exactly the ${TOOLS.length} tools`, JSON.stringify(tools.map((t) => t.name).sort()) === JSON.stringify([...TOOLS].sort()));
step("every tool schema refuses unknown arguments", tools.length > 0 && tools.every((t) => t.inputSchema?.additionalProperties === false));

const added = await request("tools/call", {
  name: "comment_add",
  arguments: { doc: "Plan.md", quote: "second week of May", body: "Does this still hold?", actor: "Ines Okafor" },
});
const thread = data(added)?.thread;
step("comment_add starts a thread", added?.result?.isError !== true && typeof thread === "string" && thread.length >= 10);
step("the document holds the thread's markers", fs.readFileSync(path.join(tree, "Plan.md"), "utf8").includes(`<!--mica:c:${thread}-->`));

const comments = await request("tools/call", { name: "comments_list", arguments: { doc: "Plan.md" } });
const found = data(comments)?.threads?.find((t) => t.thread === thread);
step(
  "comments_list shows the comment, by the actor via the client's name",
  found?.status === "open" &&
    found.comments?.length === 1 &&
    found.comments[0].body === "Does this still hold?" &&
    found.comments[0].actor?.name === "Ines Okafor" &&
    found.comments[0].actor?.via === "session-agent",
);

const before = fs.readFileSync(path.join(tree, "Plan.md"), "utf8");
const misspelt = await request("tools/call", {
  name: "comment_add",
  arguments: { doc: "Plan.md", quote: "ten teams", body: "Which ones?", actor: "Ines Okafor", occurence: 1 },
});
step("an unknown argument is refused and writes nothing", misspelt?.result?.isError === true && fs.readFileSync(path.join(tree, "Plan.md"), "utf8") === before);

child.stdin.end();
const code = await exited;
step("the server exits cleanly when its input ends", code === 0);
step("standard output carried protocol messages only", stray === 0);
step("standard error names no content", !["Ines", "Okafor", "second week", "still hold", "ten teams"].some((s) => stderr.includes(s)));

fs.rmSync(work, { recursive: true, force: true });
console.log(failures ? `${failures} step(s) failed` : "independence (mcp): ok");
process.exit(failures ? 1 : 0);

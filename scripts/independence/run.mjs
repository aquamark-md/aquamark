// SPDX-License-Identifier: MIT
/**
 * The independence test. It runs in a clean container with nothing but Node
 * and the packed packages, installs them into an empty folder, and drives a
 * whole review through the installed `aquamark` command:
 *
 *   comment, reply as a second actor from a second process, resolve,
 *   suggest and accept, list recipes, round-trip CriticMarkup, check.
 *
 * Then it searches the installed packages for host-specific code (network
 * access, platform services, hard-coded hosts) and fails if it finds any.
 *
 * Usage: node run.mjs <folder holding the packed .tgz files>
 * Output names steps and counts only, never document text.
 */
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const packs = path.resolve(process.argv[2] ?? "/packs");
const work = fs.mkdtempSync(path.join(os.tmpdir(), "independence-"));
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

// Install only the core library and the command-line tool, from the packs.
const tgz = fs.readdirSync(packs).filter((f) => f.endsWith(".tgz"));
const pick = (part) => tgz.find((f) => f.includes(`-${part}-`));
const core = pick("core");
const cli = pick("cli");
if (!core || !cli) {
  console.log("FAIL packs: core and cli tarballs are required");
  process.exit(1);
}
fs.writeFileSync(path.join(install, "package.json"), JSON.stringify({ name: "independence", private: true }));
execFileSync("npm", ["install", "--offline", "--no-audit", "--no-fund", "--loglevel=error", path.join(packs, core), path.join(packs, cli)], { cwd: install, stdio: ["ignore", "ignore", "inherit"] });
const bin = path.join(install, "node_modules", ".bin", "aquamark");
step("install core and cli from packs only", fs.existsSync(bin));

const env = { ...process.env, AQUAMARK_CONFIG_DIR: config };
function aq(args, expectCode = 0) {
  const r = spawnSync(bin, args, { cwd: tree, env, encoding: "utf8" });
  if (r.status !== expectCode) {
    console.log(`     exit ${r.status} for: ${args.slice(0, 2).join(" ")}`);
    return null;
  }
  return r.stdout;
}
const json = (out) => (out === null ? null : JSON.parse(out));

fs.writeFileSync(
  path.join(tree, "Plan.md"),
  "# Spring plan\n\nThe launch moves to the second week of May.\n\nWe ship the beta to ten teams.\n",
);
fs.writeFileSync(
  path.join(tree, "Standup.md"),
  "# Standup\n\n```mica-recipe\nevery: mon\nby: 08:45\n---\nUpdate the open items from last week's notes.\n```\n",
);

const version = aq(["--version"]);
step("--version names a package and format version", version !== null && /\d+\.\d+\.\d+/.test(version) && /0\.1/.test(version));

const added = json(aq(["comments", "add", "Plan.md", "--quote", "second week of May", "--body", "Does this still hold?", "--actor", "Ines Okafor", "--json"]));
const thread = added?.thread;
step("comment added by a first actor", typeof thread === "string" && thread.length >= 10);

// A second actor replies from a second, separate process.
const reply = spawnSync(process.execPath, [bin, "comments", "reply", "Plan.md", "--thread", thread ?? "", "--body", "Yes, confirmed with the venue.", "--actor", "Tomas Reyes", "--via", "planning-helper", "--json"], { cwd: tree, env, encoding: "utf8" });
step("reply by a second actor from a second process", reply.status === 0);

const resolved = json(aq(["comments", "resolve", "Plan.md", "--thread", thread ?? "", "--actor", "Ines Okafor", "--json"]));
step("thread resolved", resolved?.status === "resolved");

const listed = json(aq(["comments", "list", "Plan.md", "--all", "--json"]));
const t = listed?.threads?.find((x) => x.thread === thread);
step("thread lists two comments from two actors, resolved", t?.status === "resolved" && Array.isArray(t?.comments) && t.comments.length === 2);

const suggested = json(aq(["suggest", "add", "Plan.md", "--quote", "ten teams", "--with", "twelve teams", "--actor", "Tomas Reyes", "--via", "planning-helper", "--json"]));
step("replacement suggested", typeof suggested?.thread === "string");
const accepted = aq(["suggest", "accept", "Plan.md", "--thread", suggested?.thread ?? "", "--actor", "Ines Okafor", "--json"]);
const plan = fs.readFileSync(path.join(tree, "Plan.md"), "utf8");
step("suggestion accepted into the text", accepted !== null && plan.includes("twelve teams") && !plan.includes("ten teams"));

const recipes = json(aq(["recipes", "list", ".", "--json"]));
step("recipes listed, not approved", recipes?.recipes?.length === 1 && recipes.recipes[0].status === "not_approved");

// Round-trip CriticMarkup: AquaMark to CriticMarkup and back.
const pending = json(aq(["suggest", "add", "Plan.md", "--quote", "Spring plan", "--with", "Summer plan", "--actor", "Ines Okafor", "--json"]));
step("second suggestion pending", typeof pending?.thread === "string");
const before = fs.readFileSync(path.join(tree, "Plan.md"), "utf8");
step("converted to CriticMarkup", aq(["convert", "Plan.md", "--to", "criticmarkup", "--output", "Plan.critic.md", "--actor", "Ines Okafor"]) !== null);
const critic = fs.readFileSync(path.join(tree, "Plan.critic.md"), "utf8");
step("CriticMarkup output holds the replacement construct", critic.includes("{~~") && critic.includes("~>") && !critic.includes("<!--mica:"));
step("converted back from CriticMarkup", aq(["convert", "Plan.critic.md", "--from", "criticmarkup", "--output", "Plan.back.md", "--actor", "Ines Okafor"]) !== null);
const back = fs.readFileSync(path.join(tree, "Plan.back.md"), "utf8");
const { markers } = await import(path.join(install, "node_modules", "@aquamark", "core", "dist", "index.js"));
const shapes = (text) => markers.scan(text).tokens.map((tok) => markers.shape(text, tok)?.kind ?? "comment").sort().join(",");
step("round trip keeps the document text", markers.strip(back) === markers.strip(before));
step("round trip keeps the suggestion's shape", shapes(back).includes("replace"));

step("check passes on the tree", aq(["check", "."]) !== null);

// Search the installed packages for host-specific code.
const roots = ["core", "cli"].map((p) => path.join(install, "node_modules", "@aquamark", p));
const forbidden = [
  ["network module", /\b(?:node:)?(?:https?|http2|net|tls|dgram|dns)["']/],
  ["network call", /\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b/],
  ["absolute URL", /\bhttps?:\/\/(?!example\.(?:com|org)\b)[A-Za-z0-9.-]+/],
  ["host id resolution", /resolveId\s*\(\s*["'`]/],
];
const hits = [];
function scanDir(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== "node_modules") scanDir(full);
    } else if (/\.(js|mjs|cjs)$/.test(e.name) || !e.name.includes(".")) {
      const text = fs.readFileSync(full, "utf8");
      for (const [what, re] of forbidden) if (re.test(text)) hits.push(`${path.relative(install, full)}: ${what}`);
    }
  }
}
for (const r of roots) scanDir(r);
for (const h of hits) console.log(`     ${h}`);
step("no host-specific code in the built packages", hits.length === 0);

fs.rmSync(work, { recursive: true, force: true });
console.log(failures ? `${failures} step(s) failed` : "independence: ok");
process.exit(failures ? 1 : 0);

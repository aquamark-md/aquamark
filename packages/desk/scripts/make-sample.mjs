// SPDX-License-Identifier: MIT
/**
 * Writes the sample folder (packages/desk/sample) that the hosted app copies
 * into the browser's own storage for "Try the sample". Every marker and
 * thread line is made by @aquamark/core's review functions, with a fixed
 * clock and fixed random bytes, so the output is the same on every run.
 * The people and the project are invented.
 *
 *   node scripts/make-sample.mjs           write the folder
 *   node scripts/make-sample.mjs --check   fail when the folder is not what this script makes
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { review, threads } from "@aquamark/core";

const OUT = fileURLToPath(new URL("../sample", import.meta.url));

const WELCOME = `# Welcome to the sample

This folder is a small review in progress for an invented project, the
Larkspur field notebook. Nothing here is real.

- [Launch plan](Launch%20plan.md) has an open thread and a suggested change
  waiting for a decision.
- [Kickoff notes](Meetings/Kickoff.md) has a thread that is already resolved.
- [Weekly summary](Weekly%20summary.md) has a recipe: instructions a runner
  could follow on a schedule, once someone approves them.

Try the Problems panel too: one link in this folder is broken on purpose.
`;

const LAUNCH = `# Launch plan

The Larkspur field notebook ships to the first stores in the second week of May.

## Stores

We start with twelve stores in the north region. The full list is in the
[store budget](Store%20budget.md).

## Open questions

- Who signs off on the printed cover?
- Do we need a second paper supplier?
`;

const KICKOFF = `# Kickoff notes

Present: Ines Okafor, Tomas Lind, Priya Raman.

The team agreed to print the first run on recycled paper.

Next meeting: Thursday.
`;

const WEEKLY = `# Weekly summary

Each Friday this document should get a short summary of what changed in the
folder that week.

\`\`\`mica-recipe
every: fri
by: 16:00
timezone: Europe/Lisbon
changes: suggest
---
Read the documents changed this week and add a summary of at most five
bullet points under a heading with the week's date.
\`\`\`
`;

let clock = Date.parse("2026-11-30T09:00:00Z");
const now = () => new Date((clock += 7 * 60_000));
let seed = 17;
const random = (n) => {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    out[i] = seed >> 16 & 255;
  }
  return out;
};

const store = threads.memoryStore({
  "Welcome.md": WELCOME,
  "Launch plan.md": LAUNCH,
  "Meetings/Kickoff.md": KICKOFF,
  "Weekly summary.md": WEEKLY,
});
const env = { store, now, random };
// Sidecar keys are minted from the platform's random source; fixed ones keep the output stable.
await threads.createSidecar(store, "Launch plan.md", "launch-plan");
await threads.createSidecar(store, "Meetings/Kickoff.md", "kickoff");
const ines = { name: "Ines Okafor" };
const tomas = { name: "Tomas Lind" };
const priya = { name: "Priya Raman" };

async function text(p) {
  return (await store.readText(p)) ?? "";
}
function at(doc, quote) {
  const start = doc.indexOf(quote);
  if (start < 0) throw new Error(`quote not found: ${quote.length} characters`);
  return { start, end: start + quote.length };
}

// An open thread with a reply.
let doc = await text("Launch plan.md");
const open = await review.addComment(env, { path: "Launch plan.md", text: doc }, ines, at(doc, "twelve stores in the north region"), "Is twelve still right after the budget review?");
doc = await text("Launch plan.md");
await review.reply(env, { path: "Launch plan.md", text: doc }, tomas, open.thread, "Ten, I think. I will confirm with the store team on Monday.");

// A replacement waiting for a decision.
doc = await text("Launch plan.md");
await review.addSuggestion(env, { path: "Launch plan.md", text: doc }, priya, at(doc, "second week of May"), "third week of May", "The printer needs one more week.");

// A resolved thread.
doc = await text("Meetings/Kickoff.md");
const done = await review.addComment(env, { path: "Meetings/Kickoff.md", text: doc }, priya, at(doc, "recycled paper"), "Which supplier did we pick?");
doc = await text("Meetings/Kickoff.md");
await review.reply(env, { path: "Meetings/Kickoff.md", text: doc }, ines, done.thread, "The one from the spring trial.");
await review.resolve(env, { path: "Meetings/Kickoff.md", text: doc }, priya, done.thread);

const files = store.files();
const check = process.argv.includes("--check");
let differ = 0;
for (const [p, body] of Object.entries(files).sort(([a], [b]) => (a < b ? -1 : 1))) {
  const file = path.join(OUT, ...p.split("/"));
  if (check) {
    const have = await fs.readFile(file, "utf8").catch(() => null);
    if (have !== body) {
      differ++;
      process.stderr.write(`sample: ${p} differs\n`);
    }
  } else {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, body);
  }
}
if (check && differ > 0) process.exit(1);
process.stdout.write(`sample: ${check ? "ok" : "written"} (${Object.keys(files).length} files)\n`);

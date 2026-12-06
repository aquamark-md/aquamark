// SPDX-License-Identifier: MIT
/**
 * The conformance runner. It drives any implementation through a command:
 * each case's input.json is piped to the command's standard input, and the
 * JSON the command writes to standard output is compared with expected.json.
 *
 *   node conformance/run.mjs --impl "<command>" [options]
 *
 * Options:
 *   --impl <command>   Shell command that answers one case (required).
 *   --batch            Send each area's cases to one process as JSON Lines and read
 *                      one answer line per case, in order. The command must
 *                      itself expect JSON Lines.
 *   --cases <dir>      Case folder (default: conformance/cases next to this file).
 *   --area <name>      Only this area. Repeatable.
 *   --xfail <path>     Expected failures: a JSON file, or a folder searched for
 *                      files named xfail.json. Repeatable.
 *   --report <prefix>  Write <prefix>.json and <prefix>.md.
 *   --strict           Count "unsupported" answers as failures.
 *   --verbose          Print expected and actual output of failing cases.
 *   --timeout <ms>     Per case, or per area in batch mode (default 20000).
 *
 * Exit status: 0 when every case passed, was an expected failure, or was
 * unsupported (without --strict); 1 otherwise, including when an expected
 * failure unexpectedly passes; 2 on a usage error.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));

function parseArgs(argv) {
  const opts = { impl: null, batch: false, cases: path.join(here, "cases"), areas: [], xfail: [], report: null, strict: false, verbose: false, timeout: 20000 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[++i];
      if (v === undefined) usage(`${a} needs a value`);
      return v;
    };
    if (a === "--impl") opts.impl = next();
    else if (a === "--batch") opts.batch = true;
    else if (a === "--cases") opts.cases = next();
    else if (a === "--area") opts.areas.push(next());
    else if (a === "--xfail") opts.xfail.push(next());
    else if (a === "--report") opts.report = next();
    else if (a === "--strict") opts.strict = true;
    else if (a === "--verbose") opts.verbose = true;
    else if (a === "--timeout") opts.timeout = Number(next());
    else if (a === "--help" || a === "-h") usage(null);
    else usage(`unknown option ${a}`);
  }
  if (!opts.impl) usage("--impl is required");
  return opts;
}

function usage(problem) {
  const text = fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("*/")[0];
  if (problem) console.error(`run.mjs: ${problem}`);
  console.error(text.replace(/^\/\/.*\n\/\*\*\n/, "").replace(/^ \* ?/gm, ""));
  process.exit(problem ? 2 : 0);
}

/** Every case under the case folder, sorted by area then name. */
function loadCases(root, areas) {
  const out = [];
  for (const area of fs.readdirSync(root).sort()) {
    const areaDir = path.join(root, area);
    if (!fs.statSync(areaDir).isDirectory()) continue;
    if (areas.length && !areas.includes(area)) continue;
    for (const name of fs.readdirSync(areaDir).sort()) {
      const dir = path.join(areaDir, name);
      if (!fs.statSync(dir).isDirectory()) continue;
      const inputPath = path.join(dir, "input.json");
      const expectedPath = path.join(dir, "expected.json");
      if (!fs.existsSync(inputPath) || !fs.existsSync(expectedPath)) continue;
      const input = fs.readFileSync(inputPath, "utf8");
      out.push({ id: `${area}/${name}`, area, input: JSON.stringify(JSON.parse(input)), expected: JSON.parse(fs.readFileSync(expectedPath, "utf8")) });
    }
  }
  return out;
}

function findXfailFiles(p) {
  if (!fs.existsSync(p)) return [];
  if (fs.statSync(p).isFile()) return [p];
  const found = [];
  for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const full = path.join(p, entry.name);
    if (entry.isDirectory()) found.push(...findXfailFiles(full));
    else if (entry.name === "xfail.json") found.push(full);
  }
  return found;
}

/** Map of case id to a one-line reason. */
function loadXfail(paths) {
  const map = new Map();
  for (const p of paths) {
    for (const file of findXfailFiles(p)) {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      for (const [id, reason] of Object.entries(data)) map.set(id, String(reason));
    }
  }
  return map;
}

/** JSON with object keys sorted, for order-independent comparison. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function run(command, stdin, timeout) {
  return new Promise((resolve) => {
    const child = spawn(command, { shell: true, stdio: ["pipe", "pipe", "pipe"] });
    const out = [];
    let errBytes = 0;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeout);
    child.stdout.on("data", (d) => out.push(d));
    child.stderr.on("data", (d) => (errBytes += d.length));
    child.on("error", () => {});
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, timedOut, stdout: Buffer.concat(out).toString("utf8"), stderrBytes: errBytes });
    });
    child.stdin.on("error", () => {});
    child.stdin.end(stdin);
  });
}

function parseAnswer(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

function judge(c, answer, xfail) {
  let status;
  let detail = null;
  if (!answer.ok) {
    status = "fail";
    detail = answer.problem ?? "no_json";
  } else if (answer.value && typeof answer.value === "object" && answer.value.unsupported === true) {
    status = "unsupported";
  } else if (canonical(answer.value) === canonical(c.expected)) {
    status = "pass";
  } else {
    status = "fail";
    detail = "mismatch";
  }
  const reason = xfail.get(c.id);
  if (reason !== undefined) {
    if (status === "fail") return { id: c.id, area: c.area, status: "xfail", reason, actual: answer.value };
    if (status === "pass") return { id: c.id, area: c.area, status: "xpass", reason };
  }
  return { id: c.id, area: c.area, status, detail, actual: answer.value };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const cases = loadCases(opts.cases, opts.areas);
  const xfail = loadXfail(opts.xfail);
  const results = [];

  if (opts.batch) {
    const byArea = new Map();
    for (const c of cases) byArea.set(c.area, [...(byArea.get(c.area) ?? []), c]);
    for (const [, group] of byArea) {
      const res = await run(opts.impl, group.map((c) => c.input).join("\n") + "\n", opts.timeout);
      const lines = res.stdout.split("\n").filter((l) => l.trim() !== "");
      group.forEach((c, i) => {
        const line = lines[i];
        const answer = res.timedOut ? { ok: false, problem: "timeout" } : line === undefined ? { ok: false, problem: "no_answer" } : parseAnswer(line);
        results.push(judge(c, answer, xfail));
      });
    }
  } else {
    for (const c of cases) {
      const res = await run(opts.impl, c.input, opts.timeout);
      const answer = res.timedOut ? { ok: false, problem: "timeout" } : parseAnswer(res.stdout);
      results.push(judge(c, answer, xfail));
    }
  }

  const known = new Set(cases.map((c) => c.id));
  const staleXfail = [...xfail.keys()].filter((id) => !known.has(id) && (!opts.areas.length || opts.areas.includes(id.split("/")[0])));

  const areas = {};
  for (const r of results) {
    const a = (areas[r.area] ??= { cases: 0, pass: 0, fail: 0, xfail: 0, xpass: 0, unsupported: 0 });
    a.cases++;
    a[r.status]++;
  }
  const total = { cases: 0, pass: 0, fail: 0, xfail: 0, xpass: 0, unsupported: 0 };
  for (const a of Object.values(areas)) for (const k of Object.keys(total)) total[k] += a[k];

  for (const r of results) {
    if (r.status === "fail") {
      console.log(`FAIL  ${r.id} (${r.detail})`);
      if (opts.verbose) {
        const c = cases.find((x) => x.id === r.id);
        console.log(`  expected: ${canonical(c.expected)}`);
        console.log(`  actual:   ${r.actual === undefined ? "(none)" : canonical(r.actual)}`);
      }
    } else if (r.status === "xpass") console.log(`XPASS ${r.id} (listed as an expected failure, but passed)`);
  }
  for (const id of staleXfail) console.log(`STALE ${id} (listed as an expected failure, but no such case)`);

  const pad = (s, n) => String(s).padEnd(n);
  console.log(`\n${pad("area", 22)}${pad("cases", 7)}${pad("pass", 6)}${pad("xfail", 7)}${pad("fail", 6)}unsupported`);
  for (const [name, a] of Object.entries(areas)) {
    console.log(`${pad(name, 22)}${pad(a.cases, 7)}${pad(a.pass, 6)}${pad(a.xfail, 7)}${pad(a.fail + a.xpass, 6)}${a.unsupported}`);
  }
  console.log(`${pad("total", 22)}${pad(total.cases, 7)}${pad(total.pass, 6)}${pad(total.xfail, 7)}${pad(total.fail + total.xpass, 6)}${total.unsupported}`);

  if (opts.report) {
    fs.mkdirSync(path.dirname(opts.report), { recursive: true });
    const report = {
      implementation: opts.impl,
      strict: opts.strict,
      areas,
      total,
      expectedFailures: results.filter((r) => r.status === "xfail").map((r) => ({ id: r.id, reason: r.reason })),
      failures: results.filter((r) => r.status === "fail" || r.status === "xpass").map((r) => ({ id: r.id, status: r.status, detail: r.detail ?? null })),
      unsupported: results.filter((r) => r.status === "unsupported").map((r) => r.id),
    };
    fs.writeFileSync(`${opts.report}.json`, JSON.stringify(report, null, 2) + "\n");
    const md = [
      "# Conformance report",
      "",
      `Implementation command: \`${opts.impl}\``,
      "",
      "| Area | Cases | Pass | Expected failures | Failures | Unsupported |",
      "|---|---:|---:|---:|---:|---:|",
      ...Object.entries(areas).map(([n, a]) => `| ${n} | ${a.cases} | ${a.pass} | ${a.xfail} | ${a.fail + a.xpass} | ${a.unsupported} |`),
      `| **total** | ${total.cases} | ${total.pass} | ${total.xfail} | ${total.fail + total.xpass} | ${total.unsupported} |`,
      "",
    ];
    if (report.expectedFailures.length) {
      md.push("## Expected failures", "", ...report.expectedFailures.map((x) => `- \`${x.id}\`: ${x.reason}`), "");
    }
    if (report.failures.length) {
      md.push("## Failures", "", ...report.failures.map((x) => `- \`${x.id}\` (${x.status === "xpass" ? "passed but listed as an expected failure" : x.detail})`), "");
    }
    fs.writeFileSync(`${opts.report}.md`, md.join("\n"));
  }

  const bad = total.fail + total.xpass + staleXfail.length + (opts.strict ? total.unsupported : 0);
  process.exit(bad ? 1 : 0);
}

await main();

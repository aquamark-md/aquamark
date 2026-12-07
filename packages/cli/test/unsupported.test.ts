// SPDX-License-Identifier: MIT
/** Files the format does not apply to (spec 3): names ending in `.mdx`. */
import { afterEach, describe, expect, it } from "vitest";
import * as ops from "../src/ops/index.js";
import { run, sandbox, type Sandbox } from "./helpers.js";

let sb: Sandbox;
afterEach(() => sb?.cleanup());

const PAGE = "# Garden plan\n\nPlant the beans in April.\n";
const MARKED =
  "# Garden plan\n\n<!--mica:c:Marked0001-->Plant<!--/mica:c:Marked0001--> the beans in April.\n" +
  "Water them <!--mica:s+:Marked0002-->daily<!--/mica:s:Marked0002-->.\n";
const THREADS =
  '{"id":"a1b2c3d4e5f6","thread":"Marked0001","kind":"comment","ts":"2026-11-01T10:00:00Z","actor":{"name":"Ola Brandt"},"body":"When?"}\n';
const SIDECAR = {
  ".mica/k1/manifest.json": '{"aquamark":"0.1","key":"k1","document":"Plan.mdx"}\n',
  ".mica/k1/comments/comments.jsonl": THREADS,
};

describe("files whose names end in .mdx", () => {
  it("refuse every write that would put a marker or a guard in them, before anything is written", async () => {
    sb = sandbox({ "Plan.mdx": PAGE, "Notes.MDX": PAGE, "Other.md": "Plant the {++beans++} early.\n" });
    const before = sb.files();
    const attempts = [
      ["comments", "add", "Plan.mdx", "--quote", "beans", "--body", "Why?", "--actor", "Ola Brandt"],
      ["comments", "add", "Notes.MDX", "--quote", "beans", "--body", "Why?", "--actor", "Ola Brandt"],
      ["suggest", "add", "Plan.mdx", "--quote", "April", "--with", "May", "--actor", "Ola Brandt"],
      ["suggest", "add", "Plan.mdx", "--quote", "April", "--delete", "--actor", "Ola Brandt"],
      ["suggest", "add", "Plan.mdx", "--after", "April", "--insert", " or May", "--actor", "Ola Brandt"],
      ["repair", "Plan.mdx", "--actor", "Ola Brandt"],
      ["convert", "Other.md", "--from", "criticmarkup", "--output", "Out.mdx", "--actor", "Ola Brandt"],
    ];
    for (const argv of attempts) {
      const r = await run(sb, argv);
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("unsupported_document");
      expect(r.stderr).not.toContain("beans");
    }
    expect(sb.files()).toEqual(before);
  });

  it("refuses a CriticMarkup conversion in place in one", async () => {
    sb = sandbox({ "Plan.mdx": "Plant the {++beans++} early.\n" });
    await expect(
      ops.convertFromCritic(await ops.openWorkspace(sb.root), { doc: "Plan.mdx", actor: { name: "Ola Brandt" } }),
    ).rejects.toMatchObject({ code: "unsupported_document" });
    expect(sb.read("Plan.mdx")).toBe("Plant the {++beans++} early.\n");
  });

  it("can still be read, listed, converted to CriticMarkup and replied to", async () => {
    sb = sandbox({ "Plan.mdx": MARKED, ...SIDECAR });
    const list = await run(sb, ["comments", "list", "Plan.mdx", "--json"]);
    expect(list.code).toBe(0);
    expect((JSON.parse(list.stdout) as ops.ListResult).threads.map((t) => t.thread)).toEqual(["Marked0001", "Marked0002"]);
    const reply = await run(sb, ["comments", "reply", "Plan.mdx", "--thread", "Marked0001", "--body", "In April.", "--actor", "Ines Varga"]);
    expect(reply.code).toBe(0);
    expect(sb.read("Plan.mdx")).toBe(MARKED);
    const critic = await run(sb, ["convert", "Plan.mdx", "--to", "criticmarkup"]);
    expect(critic.code).toBe(0);
  });

  it("lets a suggestion in one be accepted, which takes markers out", async () => {
    sb = sandbox({ "Plan.mdx": MARKED, ...SIDECAR });
    const r = await run(sb, ["suggest", "accept", "Plan.mdx", "--thread", "Marked0002", "--actor", "Ines Varga"]);
    expect(r.code).toBe(0);
    expect(sb.read("Plan.mdx")).not.toContain("Marked0002");
  });

  it("are walked by check, which reports each marker in one as an error and nothing else", async () => {
    sb = sandbox({
      "Plan.mdx": MARKED + "[Broken](missing.md)\n",
      "docs/Clean.mdx": PAGE,
      "docs/Guide.md": "See the plan.\n",
      ...SIDECAR,
    });
    const r = await run(sb, ["check", ".", "--json"]);
    expect(r.code).toBe(1);
    const result = JSON.parse(r.stdout) as ops.CheckResult;
    expect(result.documents).toBe(3);
    expect(result.problems).toEqual([
      { file: "Plan.mdx", line: 3, code: "unsupported_document", detail: null },
      { file: "Plan.mdx", line: 3, code: "unsupported_document", detail: null },
      { file: "Plan.mdx", line: 4, code: "unsupported_document", detail: null },
      { file: "Plan.mdx", line: 4, code: "unsupported_document", detail: null },
    ]);
    expect(result.warnings).toEqual([]);
    expect(r.stdout).not.toContain("beans");
  });

  it("pass check when they hold no marker", async () => {
    sb = sandbox({ "Plan.MDX": PAGE });
    const r = await run(sb, ["check", "."]);
    expect(r.code).toBe(0);
  });
});

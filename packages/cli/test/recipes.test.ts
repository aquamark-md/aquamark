// SPDX-License-Identifier: MIT
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import * as ops from "../src/ops/index.js";
import { run, sandbox, spawnCli, type Sandbox } from "./helpers.js";

const STANDUP = "# Standup\n\n```mica-recipe\nevery: mon wed\nby: 08:45\ntimezone: America/New_York\nnotify: me, lead@example.com\n---\nUpdate \"Open items\".\n```\n\n## Open items\n";

let sb: Sandbox;
afterEach(() => sb?.cleanup());

describe("recipes", () => {
  it("reports none, not_approved, approved, changed and invalid", async () => {
    sb = sandbox({ "ops/Standup.md": STANDUP, "ops/Plain.md": "# Plain\n", "ops/Broken.md": "```mica-recipe\nevery: soon\n---\nx\n```\n" });
    const status = async (doc: string): Promise<string> => (await run(sb, ["recipes", "status", doc])).stdout.trim();
    expect(await status("ops/Plain.md")).toBe("none");
    expect(await status("ops/Broken.md")).toBe("invalid");
    expect(await status("ops/Standup.md")).toBe("not_approved");

    const r = await run(sb, ["recipes", "approve", "ops/Standup.md", "--actor", "Marta Silva", "--json"]);
    expect(r.code).toBe(0);
    const approved = JSON.parse(r.stdout) as ops.ApproveResult;
    expect(approved.status).toBe("approved");
    expect(approved.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await status("ops/Standup.md")).toBe("approved");

    // The approval lives in the config directory, outside the tree; the tree is untouched.
    expect(approved.file).toBe(path.join(sb.config, "approvals.jsonl"));
    const records = fs.readFileSync(approved.file, "utf8").trim().split("\n").map((l) => JSON.parse(l) as ops.ApprovalRecord);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ root: sb.root, document: "ops/Standup.md", hash: approved.hash, actor: { name: "Marta Silva" } });
    expect(Object.keys(sb.files()).sort()).toEqual(["ops/Broken.md", "ops/Plain.md", "ops/Standup.md"]);

    // Any change to the block voids the approval.
    sb.write("ops/Standup.md", STANDUP.replace("08:45", "09:00"));
    expect(await status("ops/Standup.md")).toBe("changed");
    // Text outside the block does not.
    sb.write("ops/Standup.md", STANDUP + "\nMore notes.\n");
    expect(await status("ops/Standup.md")).toBe("approved");

    const json = JSON.parse((await run(sb, ["recipes", "status", "ops/Broken.md", "--json"])).stdout) as ops.RecipeInfo;
    expect(json).toMatchObject({ status: "invalid", line: 1, reason: "bad_every" });
  });

  it("lists recipes with their schedule and status", async () => {
    sb = sandbox({ "ops/Standup.md": STANDUP, "ops/Plain.md": "# Plain\n", "ops/sub/Daily.md": "```mica-recipe\nevery: day\nby: hourly\nscope: folder\nchanges: suggest\n---\nTidy.\n```\n" });
    const r = await run(sb, ["recipes", "list", "ops", "--json"]);
    const list = JSON.parse(r.stdout) as { recipes: ops.RecipeInfo[] };
    expect(list.recipes.map((x) => [x.doc, x.line, x.status])).toEqual([
      ["ops/Standup.md", 3, "not_approved"],
      ["ops/sub/Daily.md", 1, "not_approved"],
    ]);
    expect(list.recipes[0]!.schedule).toEqual({ every: "mon wed", by: ["08:45"], timezone: "America/New_York", scope: "doc", changes: "edit", notify: 2 });
    const text = await run(sb, ["recipes", "list", "ops"]);
    expect(text.stdout).toBe(
      "ops/Standup.md:3  not_approved  every mon wed by 08:45 America/New_York, scope doc, changes edit, notify 2\n" +
        "ops/sub/Daily.md:1  not_approved  every day by hourly, scope folder, changes suggest\n",
    );
    expect(text.stdout).not.toContain("example.com");
  });

  it("refuses approval by an agent, of an invalid block, of a document without one, and without an actor", async () => {
    sb = sandbox({ "ops/Standup.md": STANDUP, "ops/Plain.md": "# Plain\n", "ops/Broken.md": "```mica-recipe\nevery: soon\n---\nx\n```\n" });
    let r = await run(sb, ["recipes", "approve", "ops/Standup.md", "--actor", "Marta Silva", "--via", "desk-agent"]);
    expect([r.code, r.stderr.includes("[agent_approval]")]).toEqual([1, true]);
    r = await run(sb, ["recipes", "approve", "ops/Broken.md", "--actor", "Marta Silva"]);
    expect([r.code, r.stderr.includes("[recipe_invalid]")]).toEqual([1, true]);
    r = await run(sb, ["recipes", "approve", "ops/Plain.md", "--actor", "Marta Silva"]);
    expect([r.code, r.stderr.includes("[no_recipe]")]).toEqual([1, true]);
    r = await run(sb, ["recipes", "approve", "ops/Standup.md"]);
    expect(r.code).toBe(2);
    expect(fs.existsSync(sb.config)).toBe(false);
  });

  it("refuses to keep approvals inside the tree", async () => {
    sb = sandbox({ "ops/Standup.md": STANDUP });
    const r = await spawnCli(sb, ["recipes", "approve", "ops/Standup.md", "--actor", "Marta Silva"], "", { AQUAMARK_CONFIG_DIR: path.join(sb.root, "conf") });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[config_in_tree]");
    expect(Object.keys(sb.files())).toEqual(["ops/Standup.md"]);
  });

  it("finds the config directory", () => {
    expect(ops.configDir({ env: { AQUAMARK_CONFIG_DIR: "/x/conf" } })).toBe(path.resolve("/x/conf"));
    expect(ops.configDir({ env: { XDG_CONFIG_HOME: "/x/xdg" }, platform: "linux" })).toBe(path.join("/x/xdg", "aquamark"));
    expect(ops.configDir({ env: { APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, platform: "win32" })).toBe(path.join("C:\\Users\\a\\AppData\\Roaming", "aquamark"));
    expect(ops.configDir({ env: {}, platform: "darwin", home: "/home/a" })).toBe(path.join("/home/a", ".config", "aquamark"));
    expect(ops.CONFIG_DIR_VARIABLE).toBe("AQUAMARK_CONFIG_DIR");
  });
});

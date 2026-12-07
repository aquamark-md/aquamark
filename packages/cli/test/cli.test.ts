// SPDX-License-Identifier: MIT
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SPEC_VERSION } from "@aquamark/core";
import { REPO, run, sandbox, spawnCli, type Sandbox } from "./helpers.js";

let sb: Sandbox;
afterEach(() => sb?.cleanup());

const NAME = fs.readFileSync(path.join(REPO, "NAME"), "utf8").trim();
const VERSION = (JSON.parse(fs.readFileSync(path.join(REPO, "packages", "cli", "package.json"), "utf8")) as { version: string }).version;

describe("the command line", () => {
  it("prints the package and format versions", async () => {
    sb = sandbox();
    const r = await spawnCli(sb, ["--version"]);
    expect(r).toEqual({ code: 0, stdout: `${NAME} ${VERSION} (format ${SPEC_VERSION})\n`, stderr: "" });
  });

  it("prints usage for --help, and to standard error with exit 2 when no command is given", async () => {
    sb = sandbox();
    const help = await run(sb, ["--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain(`${NAME} comments add <doc> --quote <text>`);
    const none = await run(sb, []);
    expect(none.code).toBe(2);
    expect(none.stderr).toContain("Usage:");
  });

  it("refuses unknown commands and options with exit 2, without echoing values", async () => {
    sb = sandbox({ "a.md": "Text.\n" });
    for (const argv of [["frobnicate"], ["comments"], ["comments", "delete", "a.md"], ["check", "a.md", "--all"], ["comments", "list", "a.md", "--quote", "x"], ["check", "a.md", "--nope=private words"]]) {
      const r = await run(sb, argv);
      expect(r.code, argv.join(" ")).toBe(2);
      expect(r.stderr).not.toContain("private words");
    }
    const unknown = await run(sb, ["private words"]);
    expect(unknown.stderr).not.toContain("private words");
    // A value that starts with a dash is still a value: here a quote the document lacks.
    const r = await run(sb, ["comments", "add", "a.md", "--quote", "-private-text", "--body", "x", "--actor", "A"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("quote_not_found");
    expect(r.stderr).not.toContain("private-text");
  });

  it("prints an error as JSON with --json", async () => {
    sb = sandbox({ "a.md": "Text.\n" });
    const r = await run(sb, ["comments", "add", "a.md", "--quote", "missing", "--body", "x", "--actor", "A", "--json"]);
    expect(r.code).toBe(1);
    expect(JSON.parse(r.stdout)).toEqual({ error: { code: "quote_not_found", message: "the quote does not appear in the document" } });
  });

  it("never puts document text, bodies or names in an error", async () => {
    sb = sandbox({ "a.md": "Confidential plan text.\n" });
    const runs = [
      await run(sb, ["comments", "add", "a.md", "--quote", "Secret Phrase", "--body", "Hidden body", "--actor", "Hidden Person"]),
      await run(sb, ["suggest", "add", "a.md", "--quote", "Confidential", "--with", "<!--mica:c:abcdefghij-->", "--actor", "Hidden Person"]),
      await run(sb, ["comments", "reply", "a.md", "--thread", "abcdefghij12", "--body", "Hidden body", "--actor", "Hidden Person"]),
    ];
    for (const r of runs) {
      expect(r.code).not.toBe(0);
      for (const s of ["Confidential", "Secret Phrase", "Hidden body", "Hidden Person"]) expect(r.stderr).not.toContain(s);
    }
  });
});

describe("option values that start with a dash", () => {
  it("keeps a value after a string option even when it starts with -", async () => {
    const { attachValues } = await import("../src/cli.js");
    expect(attachValues(["comments", "reply", "a.md", "--thread", "-x7Lw2RtY9p", "--body", "-", "--json"])).toEqual([
      "comments",
      "reply",
      "a.md",
      "--thread=-x7Lw2RtY9p",
      "--body=-",
      "--json",
    ]);
    expect(attachValues(["--quote", "- item", "--", "--thread", "x"])).toEqual(["--quote=- item", "--", "--thread", "x"]);
  });
});

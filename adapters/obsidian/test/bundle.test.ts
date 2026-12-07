// SPDX-License-Identifier: MIT
/** The plugin bundles to one main.js with nothing the app cannot load and no network use. */
import fs from "node:fs";
import { builtinModules } from "node:module";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import esbuild from "esbuild";
import { EXTERNALS, options } from "../esbuild.config.mjs";

const builtins = new Set([...builtinModules, ...builtinModules.map((m) => `node:${m}`)]);

describe("bundle", () => {
  it("builds main.js with only the app's own modules as externals", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aquamark-bundle-"));
    try {
      const outfile = path.join(dir, "main.js");
      const result = await esbuild.build(options({ outfile, metafile: true, logLevel: "silent" }));
      expect(result.errors).toEqual([]);
      expect(fs.existsSync(outfile)).toBe(true);
      const meta = result.metafile as esbuild.Metafile;
      const outputs = Object.values(meta.outputs);
      expect(outputs).toHaveLength(1);
      const out = outputs[0] as esbuild.Metafile["outputs"][string];

      // Every import left in the bundle is an external the app supplies, and none is a Node module.
      for (const imp of out.imports) {
        expect(imp.external).toBe(true);
        expect(builtins.has(imp.path)).toBe(false);
        expect(EXTERNALS.includes(imp.path)).toBe(true);
      }
      expect(out.imports.map((i) => i.path)).not.toContain("fs");
      expect(out.imports.map((i) => i.path)).not.toContain("path");

      // The editor packages are left to the app: imported, never bundled.
      const imported = out.imports.map((i) => i.path);
      expect(imported).toContain("@codemirror/state");
      expect(imported).toContain("@codemirror/view");

      // @aquamark/codemirror and @aquamark/core are bundled.
      const inputs = Object.keys(out.inputs);
      expect(inputs.some((i) => /(^|\/)packages\/codemirror\//.test(i))).toBe(true);
      expect(inputs.some((i) => /(^|\/)packages\/core\//.test(i))).toBe(true);

      // Nothing the app supplies was bundled, and no Node module either.
      for (const input of inputs) {
        expect(input).not.toMatch(/node_modules\/(obsidian|@codemirror|@lezer|electron|style-mod|w3c-keyname|crelt)\//);
        expect(input).not.toMatch(/(^|\/)@(codemirror|lezer)\//);
        expect(input).not.toMatch(/node-store/);
        expect(builtins.has(input)).toBe(false);
      }

      // No network API in the bundle's code.
      const code = fs.readFileSync(outfile, "utf8");
      expect(code).not.toMatch(/\bfetch\s*\(/);
      expect(code).not.toMatch(/XMLHttpRequest|WebSocket|EventSource|sendBeacon|requestUrl/);
      expect(code).not.toMatch(/require\(["'](?:node:)?(?:fs|path|child_process|os|http|https|net)["']\)/);
      expect(code).toMatch(/module\.exports/);
      // None of the editor's own code came along by another path.
      expect(code).not.toMatch(/\bclass (EditorView|EditorState|ChangeSet|Text|RangeSet|Facet|StateField)\b/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

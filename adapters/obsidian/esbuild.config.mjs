// SPDX-License-Identifier: MIT
/**
 * Bundle the plugin into one `main.js` the app loads: CommonJS, with the app's
 * own module and the editor packages it supplies left as externals.
 *
 *   node esbuild.config.mjs            build dist/main.js
 *   node esbuild.config.mjs --watch    rebuild on change
 */
import { builtinModules } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import esbuild from "esbuild";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Supplied by the app at run time; never bundled. */
export const EXTERNALS = [
  "obsidian",
  "electron",
  "@codemirror/autocomplete",
  "@codemirror/collab",
  "@codemirror/commands",
  "@codemirror/language",
  "@codemirror/lint",
  "@codemirror/search",
  "@codemirror/state",
  "@codemirror/view",
  "@lezer/common",
  "@lezer/highlight",
  "@lezer/lr",
  ...builtinModules,
  ...builtinModules.map((m) => `node:${m}`),
];

/** The build options, with the output file and any overrides. */
export function options(overrides = {}) {
  return {
    absWorkingDir: here,
    entryPoints: [path.join(here, "src", "main.ts")],
    bundle: true,
    format: "cjs",
    platform: "browser",
    target: "es2021",
    treeShaking: true,
    minify: false,
    sourcemap: false,
    legalComments: "inline",
    logLevel: "warning",
    external: EXTERNALS,
    outfile: path.join(here, "dist", "main.js"),
    ...overrides,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (process.argv.includes("--watch")) {
    const ctx = await esbuild.context(options());
    await ctx.watch();
  } else {
    await esbuild.build(options());
  }
}

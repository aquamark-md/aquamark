// SPDX-License-Identifier: MIT
/** Build a page of e2e/pages, or the app, into a temporary folder for the browser tests. */
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { browserAliases } from "../vite.config.js";

export async function buildPages(): Promise<string> {
  const out = await fs.mkdtemp(path.join(os.tmpdir(), "desk-e2e-"));
  await build({
    configFile: false,
    root: fileURLToPath(new URL("./pages", import.meta.url)),
    base: "./",
    logLevel: "warn",
    publicDir: false,
    resolve: { alias: browserAliases() },
    build: { outDir: out, emptyOutDir: true, assetsInlineLimit: 0, modulePreload: { polyfill: false }, target: "es2022" },
  });
  return out;
}

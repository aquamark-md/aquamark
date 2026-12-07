// SPDX-License-Identifier: MIT
/**
 * Obsidian's official lint rules (eslint-plugin-obsidianmd, recommended), for
 * this folder only. The repository's eslint.config.js imports this file; it is
 * not named eslint.config.mjs, which ESLint would take as this folder's own config.
 *
 * The rules look for manifest.json in the working directory, which is the
 * repository root when lint runs, so the manifest's minAppVersion is passed to
 * no-unsupported-api here.
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";

const here = fileURLToPath(new URL(".", import.meta.url));
const manifest = JSON.parse(fs.readFileSync(new URL("./manifest.json", import.meta.url), "utf8"));
const basePath = "adapters/obsidian";

export default defineConfig(
  { basePath, extends: [obsidianmd.configs.recommended] },
  {
    basePath,
    files: ["**/*.{ts,cts,mts,tsx}"],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: here } },
  },
  {
    basePath,
    files: ["src/**/*.ts"],
    rules: { "obsidianmd/no-unsupported-api": ["error", { minAppVersion: manifest.minAppVersion }] },
  },
);

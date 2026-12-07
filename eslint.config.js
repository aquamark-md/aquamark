// SPDX-License-Identifier: MIT
import fs from "node:fs";
import tseslint from "typescript-eslint";

// An adapter may bring the lint rules of the app it runs in, as
// adapters/<name>/eslint.app.config.mjs, already flattened and scoped to its folder.
const adapterConfigs = [];
for (const name of fs.existsSync("adapters") ? fs.readdirSync("adapters").sort() : []) {
  const file = new URL(`./adapters/${name}/eslint.app.config.mjs`, import.meta.url);
  if (fs.existsSync(file)) adapterConfigs.push(...(await import(file.href)).default);
}

export default tseslint.config(
  { ignores: ["**/dist/**", "**/node_modules/**", "conformance/cases/**", "conformance/reports/**"] },
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-console": ["error", { allow: ["error"] }],
    },
  },
  {
    files: ["scripts/**", "conformance/*.mjs", "packages/cli/src/**", "packages/mcp/src/**", "packages/core/src/conformance/**"],
    rules: { "no-console": "off" },
  },
  ...adapterConfigs,
);

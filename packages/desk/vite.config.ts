// SPDX-License-Identifier: MIT
/**
 * Builds the browser app. `--mode server` writes the app the local server
 * serves to dist/app. `--mode hosted` writes the static app, with
 * relative paths so it can be served from any sub-path, to dist/hosted.
 */
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Alias } from "vite";

/**
 * The app runs the command's `check` in the browser. `@aquamark/cli/ops`
 * points at that one module, and the Node modules its workspace helpers
 * import point at a stand-in that is never called (src/app/node-stub.ts).
 */
export function browserAliases(): Alias[] {
  const ops = fileURLToPath(import.meta.resolve("@aquamark/cli/ops"));
  const stub = fileURLToPath(new URL("./src/app/node-stub.ts", import.meta.url));
  return [
    { find: /^@aquamark\/cli\/ops$/, replacement: path.join(path.dirname(ops), "check.js") },
    { find: /^@aquamark\/core\/node$/, replacement: stub },
    { find: /^node:(fs\/promises|path|os)$/, replacement: stub },
  ];
}

export default defineConfig(({ mode }) => {
  const target = mode === "server" ? "local" : "hosted";
  return {
    root: fileURLToPath(new URL(`./app/${target}`, import.meta.url)),
    base: "./",
    publicDir: false,
    logLevel: "warn",
    resolve: { alias: browserAliases() },
    build: {
      outDir: fileURLToPath(new URL(`./dist/${target === "local" ? "app" : "hosted"}`, import.meta.url)),
      emptyOutDir: true,
      sourcemap: false,
      target: "es2022",
      assetsInlineLimit: 0,
      modulePreload: { polyfill: false },
      reportCompressedSize: false,
    },
  };
});

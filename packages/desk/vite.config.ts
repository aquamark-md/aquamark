// SPDX-License-Identifier: MIT
/**
 * Builds the browser app. `--mode server` writes the app the local server
 * serves to dist/app. `--mode hosted` writes the static app, with
 * relative paths so it can be served from any sub-path, to dist/hosted.
 */
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig(({ mode }) => {
  const target = mode === "server" ? "local" : "hosted";
  return {
    root: fileURLToPath(new URL(`./app/${target}`, import.meta.url)),
    base: "./",
    publicDir: false,
    logLevel: "warn",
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

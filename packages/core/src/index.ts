// SPDX-License-Identifier: MIT
/**
 * The AquaMark core library: markers, placement, threads and sidecars,
 * review actions, recipes, links and the rendering profile, as pure functions
 * over text and a small storage interface. No runtime dependencies, no
 * network, no DOM.
 */
export * from "./types.js";
export * as markers from "./markers/index.js";
export * as placement from "./placement/index.js";
export * as threads from "./threads/index.js";
export * as review from "./review/index.js";
export * as recipes from "./recipes/index.js";
export * as links from "./links/index.js";
export * as render from "./render/index.js";

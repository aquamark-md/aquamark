// SPDX-License-Identifier: MIT
/** Types for esbuild.config.mjs, for the tests that build the bundle. */
import type { BuildOptions } from "esbuild";

/** Modules the app supplies at run time; never bundled. */
export declare const EXTERNALS: string[];
/** The build options, with any overrides. */
export declare function options(overrides?: BuildOptions): BuildOptions;

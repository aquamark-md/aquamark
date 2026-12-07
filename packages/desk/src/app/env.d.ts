// SPDX-License-Identifier: MIT
declare module "*.css";

/** The part of the bundler's `import.meta.glob` the app uses, to bundle the sample folder. */
interface ImportMeta {
  glob<T>(patterns: string | string[], options: { query?: string; import?: string; eager: true; exhaustive?: boolean }): Record<string, T>;
}

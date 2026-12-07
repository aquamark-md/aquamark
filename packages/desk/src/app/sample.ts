// SPDX-License-Identifier: MIT
/**
 * The sample folder (packages/desk/sample), bundled into the hosted app as
 * text, for "Try the sample": it is copied into the browser's own storage
 * and reviewed there like any folder. The people and project are invented.
 */
import type { Storage } from "../storage/types.js";

const PREFIX = "../../sample/";

// `exhaustive` takes in the `.mica` sidecar folders, which a glob skips by default.
const RAW = import.meta.glob<string>(["../../sample/**/*.md", "../../sample/**/.mica/**/*"], { query: "?raw", import: "default", eager: true, exhaustive: true });

/** The sample's files: tree path to text. */
export function sampleFiles(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, text] of Object.entries(RAW)) if (key.startsWith(PREFIX)) out[key.slice(PREFIX.length)] = text;
  return out;
}

/** Copy the sample into an empty folder. Refuses to overwrite anything. */
export async function copySample(storage: Storage): Promise<number> {
  const files = sampleFiles();
  for (const [p, text] of Object.entries(files)) await storage.write(p, text, null);
  return Object.keys(files).length;
}

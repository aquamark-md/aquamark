// SPDX-License-Identifier: MIT
/**
 * The person's name, kept in the command's configuration directory, beside
 * its approvals and run records: `desk.json`, readable by its owner only.
 */
import fs from "node:fs/promises";
import path from "node:path";

export const NAME_FILE = "desk.json";
/** The longest name, as the command allows. */
export const MAX_NAME = 200;

export async function readName(configDir: string): Promise<string | null> {
  try {
    const v = JSON.parse(await fs.readFile(path.join(configDir, NAME_FILE), "utf8")) as { name?: unknown };
    return typeof v.name === "string" && v.name.trim() !== "" ? v.name : null;
  } catch {
    return null;
  }
}

export async function writeName(configDir: string, name: string): Promise<void> {
  await fs.mkdir(configDir, { recursive: true, mode: 0o700 });
  const file = path.join(configDir, NAME_FILE);
  let other: Record<string, unknown> = {};
  try {
    const v = JSON.parse(await fs.readFile(file, "utf8")) as unknown;
    if (typeof v === "object" && v !== null && !Array.isArray(v)) other = v as Record<string, unknown>;
  } catch {
    // A missing or unreadable file is replaced.
  }
  await fs.writeFile(file, `${JSON.stringify({ ...other, name })}\n`, { mode: 0o600 });
}

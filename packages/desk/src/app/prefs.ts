// SPDX-License-Identifier: MIT
/**
 * Small settings kept in the browser's storage. Every call is wrapped: a
 * browser that refuses storage (private windows, blocked cookies, a full
 * quota) still works, and the value lives in memory for the visit.
 */

const memory = new Map<string, string>();
const PREFIX = "aquamark-desk:";

function area(): globalThis.Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function getPref(key: string): string | null {
  try {
    const v = area()?.getItem(PREFIX + key);
    if (v !== null && v !== undefined) return v;
  } catch {
    // Refused: fall back to memory.
  }
  return memory.get(key) ?? null;
}

export function setPref(key: string, value: string | null): void {
  if (value === null) memory.delete(key);
  else memory.set(key, value);
  try {
    const a = area();
    if (!a) return;
    if (value === null) a.removeItem(PREFIX + key);
    else a.setItem(PREFIX + key, value);
  } catch {
    // Refused: the value stays in memory.
  }
}

// SPDX-License-Identifier: MIT
/** Shared pieces for the tests: a seeded random source, a clock, and a note writer over a store. */
import { AquaMarkError, type FileStore } from "@aquamark/core";
import type { DocumentEdit, DocumentWriter, ReviewEnv } from "../src/review";
import { adapterStore } from "../src/store";
import { fakeAdapter, fakeNormalize, type FakeAdapter } from "./fake-adapter";

/** The same bytes for the same seed, so two runs mint the same tokens and ids. */
export function seededRandom(seed: number): (n: number) => Uint8Array {
  let s = seed >>> 0;
  return (n) => {
    const out = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      s = (s + 0x6d2b79f5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      out[i] = ((t ^ (t >>> 14)) >>> 0) & 0xff;
    }
    return out;
  };
}

/** A clock that starts at a fixed time and moves on one second per reading. */
export function steppingClock(start = Date.UTC(2026, 10, 2, 9, 0, 0)): () => Date {
  let t = start;
  return () => {
    const d = new Date(t);
    t += 1000;
    return d;
  };
}

/** Writes a note through the store, refusing a stale one, as the host does through the vault. */
export function storeWriter(store: FileStore, log: DocumentEdit[] = []): DocumentWriter {
  return {
    async apply(e) {
      if ((await store.readText(e.path)) !== e.before) throw new AquaMarkError("stale_document", "the note changed");
      log.push(e);
      await store.writeText(e.path, e.after);
    },
    async rollback(e) {
      try {
        if ((await store.readText(e.path)) === e.after) await store.writeText(e.path, e.before);
      } catch {
        // Left as it is.
      }
    },
  };
}

export interface Vault {
  adapter: FakeAdapter;
  store: FileStore;
  env: ReviewEnv;
  edits: DocumentEdit[];
}

/** A fake vault holding `files`, and an env writing as `actorName` with a seeded random source and a stepping clock. */
export function vault(files: Record<string, string>, actorName: string | null = "Ines Okafor", seed = 7): Vault {
  const adapter = fakeAdapter(files);
  const store = adapterStore(adapter, fakeNormalize);
  const edits: DocumentEdit[] = [];
  return { adapter, store, edits, env: { store, actorName, writer: storeWriter(store, edits), now: steppingClock(), random: seededRandom(seed) } };
}

/** The comments file of the only sidecar in the vault, or undefined. */
export function commentsOf(adapter: FakeAdapter): string | undefined {
  return [...adapter.files.entries()].find(([p]) => p.endsWith("comments/comments.jsonl"))?.[1];
}

/** The parsed lines of a comments file. */
export function linesOf(text: string | undefined): Record<string, unknown>[] {
  return (text ?? "").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as Record<string, unknown>);
}

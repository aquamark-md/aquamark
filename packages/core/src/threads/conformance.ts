// SPDX-License-Identifier: MIT
/**
 * Conformance handler for the `threads` and `sidecar` areas. The answer
 * formats are defined in conformance/cases/threads/README.md and
 * conformance/cases/sidecar/README.md.
 */
import { UNSUPPORTED, type CaseInput } from "../conformance/protocol.js";
import type { Actor, AnchorLine, ClaimLine, DetachedLine, FileStore, FoldedThread, SidecarRef, ThreadLine } from "../types.js";
import {
  appendLine,
  claimHolder,
  createSidecar,
  findSidecar,
  fold,
  isAnchored,
  mayAnswer,
  memoryStore,
  mergeCopies,
  moveDocument,
  repairManifest,
  sidecarPaths,
  utf8Length,
  validateLine,
} from "./index.js";

function actorOut(a: Actor): Record<string, string> {
  const out: Record<string, string> = { name: a.name };
  if (typeof a.via === "string") out.via = a.via;
  if (typeof a.id === "string") out.id = a.id;
  return out;
}

function anchorOut(a: AnchorLine | null): unknown {
  return a && { id: a.id, quote: a.quote, heading: a.heading, shape: a.shape };
}

function detachedOut(d: DetachedLine | null): unknown {
  if (!d) return null;
  const out: Record<string, unknown> = { id: d.id, quote: d.quote, heading: d.heading };
  for (const key of ["heading_level", "heading_occurrence", "heading_ancestors"] as const) if (d[key] !== undefined) out[key] = d[key];
  return out;
}

function claimOut(c: ClaimLine): unknown {
  return { id: c.id, of: c.of, ttl_s: c.ttl_s, ts: c.ts, actor: actorOut(c.actor) };
}

function threadOut(t: FoldedThread): unknown {
  return {
    token: t.token,
    status: t.status,
    decision: t.decision && { kind: t.decision.kind, shape: t.decision.shape, ts: t.decision.ts, actor: actorOut(t.decision.actor) },
    anchor: anchorOut(t.anchor),
    detached: detachedOut(t.detached),
    comments: t.comments.map((c) => ({ id: c.id, actor: actorOut(c.actor), ts: c.ts, body: c.body, edited_ts: c.editedTs })),
    claims: t.claims.map(claimOut),
  };
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

async function append(input: CaseInput): Promise<unknown> {
  const ref = sidecarPaths("Notes.md", "kAppendCase1");
  const existing = typeof input.existing === "string" ? input.existing : null;
  const files: Record<string, string> = {};
  if (existing !== null) {
    let text = existing;
    if (typeof input.existing_bytes === "number") {
      const fill = input.existing_bytes - utf8Length(existing);
      if (fill > 0) text += " ".repeat(fill - 1) + "\n";
    }
    files[ref.commentsPath] = text;
  }
  const inner = memoryStore(files);
  const mode = str(input.store);
  const others = Array.isArray(input.others) ? input.others.map(String) : [];
  let calls = 0;
  const store: FileStore = {
    ...inner,
    async appendText(p, text) {
      calls++;
      const lost = mode === "drops_all" || (mode === "drops_first" && calls === 1);
      if (!lost) await inner.appendText(p, text);
      if (calls === 1) for (const other of others) await inner.appendText(p, other + "\n");
    },
  };
  const result = await appendLine(store, ref, JSON.parse(str(input.line)) as ThreadLine);
  const out: Record<string, unknown> = result.ok
    ? { ok: true, attempts: result.attempts }
    : { ok: false, error: result.error, attempts: result.attempts };
  out.bytes = (await inner.size(ref.commentsPath)) ?? 0;
  if (typeof input.existing_bytes !== "number") out.text = await inner.readText(ref.commentsPath);
  return out;
}

async function threads(input: CaseInput): Promise<unknown> {
  switch (input.op) {
    case "fold": {
      const r = fold(str(input.jsonl));
      return { threads: r.threads.map(threadOut), skipped: r.skipped, unknown: r.unknown };
    }
    case "validate":
      return { issues: validateLine(input.line as ThreadLine) };
    case "anchored":
      return { anchored: isAnchored(str(input.doc), str(input.token)) };
    case "merge":
      return { text: mergeCopies(str(input.a), str(input.b)) };
    case "claims": {
      const copies = Array.isArray(input.copies) ? input.copies.map(str) : null;
      const text = copies ? mergeCopies(copies[0] ?? "", copies[1] ?? "") : str(input.jsonl);
      const thread = fold(text).threads.find((t) => t.token === input.thread);
      const now = new Date(str(input.now));
      const comment = str(input.comment);
      const holder = thread ? claimHolder(thread, comment, now) : null;
      return {
        may_answer: thread ? mayAnswer(thread, comment, input.actor as Actor, now) : true,
        active_claim: holder?.claim.id ?? null,
        until: holder?.until ?? null,
      };
    }
    case "append":
      return append(input);
    default:
      return UNSUPPORTED;
  }
}

function manifestsOf(files: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [p, text] of Object.entries(files)) {
    if (!/(^|\/)\.mica\/[^/]+\/manifest\.json$/.test(p)) continue;
    try {
      out[p] = JSON.parse(text);
    } catch {
      out[p] = null;
    }
  }
  return out;
}

async function sidecar(input: CaseInput): Promise<unknown> {
  const store = memoryStore((input.files ?? {}) as Record<string, string>);
  const doc = str(input.document);
  switch (input.op) {
    case "find": {
      const r = await findSidecar(store, doc);
      if (r.status === "none") return { status: "none" };
      if (r.status === "ambiguous_sidecar") return { status: r.status, keys: r.candidates.map((c) => c.key).sort() };
      return { status: "found", via: r.via, key: r.sidecar.key };
    }
    case "ensure": {
      // ensureSidecar mints a random key; this follows the same steps with the case's key.
      const r = await findSidecar(store, doc);
      if (r.status === "ambiguous_sidecar") return { error: "ambiguous_sidecar" };
      let ref: SidecarRef;
      let via: string;
      if (r.status === "none") {
        ref = await createSidecar(store, doc, str(input.new_key));
        via = "created";
      } else {
        ref = r.sidecar;
        via = r.via;
        if (r.repairManifest) await repairManifest(store, ref, doc.slice(doc.lastIndexOf("/") + 1));
      }
      return { key: ref.key, via, manifest: JSON.parse((await store.readText(ref.manifestPath)) ?? "null") };
    }
    case "move": {
      await moveDocument(store, str(input.from), str(input.to));
      const files = store.files();
      return { paths: Object.keys(files).sort(), manifests: manifestsOf(files) };
    }
    default:
      return UNSUPPORTED;
  }
}

export function handle(input: CaseInput): unknown {
  if (input.area === "threads") return threads(input);
  if (input.area === "sidecar") return sidecar(input);
  return UNSUPPORTED;
}

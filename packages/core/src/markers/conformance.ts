// SPDX-License-Identifier: MIT
/** Conformance handler for the `markers` area (see conformance/README.md). */
import { UNSUPPORTED, type CaseInput } from "../conformance/protocol.js";
import { accept, reject, remove, scan, shape, strip } from "./index.js";

export function handle(input: CaseInput): unknown {
  if (input.op !== "markers") return UNSUPPORTED;
  const text = input.text;
  if (typeof text !== "string") return { error: "invalid_input" };
  const offsets = input.offsets === true;
  const query = Array.isArray(input.query) ? input.query.filter((q): q is string => typeof q === "string") : [];
  const found = scan(text);
  const perToken = <T>(fn: (token: string) => T): Record<string, T> =>
    Object.fromEntries(query.map((token) => [token, fn(token)]));
  return {
    segments: found.segments.map((s) => ({
      token: s.token,
      kind: s.kind,
      inner: s.inner,
      ...(offsets ? { start: s.start, end: s.end, inner_start: s.innerStart, inner_end: s.innerEnd } : {}),
    })),
    orphans: found.orphans.map((o) => ({
      token: o.token,
      marker: o.marker,
      ...(offsets ? { start: o.start, end: o.end } : {}),
    })),
    tokens: found.tokens,
    stripped: strip(text),
    shape: perToken((t) => shape(text, t)),
    accept: perToken((t) => accept(text, t)),
    reject: perToken((t) => reject(text, t)),
    remove: perToken((t) => remove(text, t)),
  };
}

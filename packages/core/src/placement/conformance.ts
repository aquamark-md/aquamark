// SPDX-License-Identifier: MIT
/** Conformance handler for the `placement` area (see conformance/README.md). */
import { UNSUPPORTED, type CaseInput } from "../conformance/protocol.js";
import { anchorRange, suggestionRange } from "./index.js";

export function handle(input: CaseInput): unknown {
  if (input.op !== "anchor" && input.op !== "suggestion") return UNSUPPORTED;
  const { doc, select } = input;
  if (typeof doc !== "string" || typeof select !== "string") return { error: "invalid_input" };
  const at = doc.indexOf(select);
  if (at < 0) return { error: "selection_not_found" };
  const point = input.point === true;
  const range = { start: at, end: point ? at : at + select.length };
  if (input.op === "anchor") {
    const r = anchorRange(doc, range);
    return point ? { offset: r.start } : { text: doc.slice(r.start, r.end) };
  }
  const r = suggestionRange(doc, range);
  return { text: doc.slice(r.start, r.end) };
}

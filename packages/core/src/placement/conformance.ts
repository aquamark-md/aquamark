// SPDX-License-Identifier: MIT
/** Conformance handler for the `placement` area (see conformance/README.md). */
import { UNSUPPORTED, type CaseInput } from "../conformance/protocol.js";
import { addComment, addMissingGuards, addSuggestion, anchorRange, suggestionRange, unguardedMarkers } from "./index.js";

const SELECTION_OPS = ["anchor", "suggestion", "write-comment", "write-suggestion"];

/** The 1-based line that holds `offset`. */
function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i++) if (text.charCodeAt(i) === 10) line++;
  return line;
}

export function handle(input: CaseInput): unknown {
  const { doc } = input;
  if (input.op === "guards") {
    if (typeof doc !== "string") return { error: "invalid_input" };
    const repaired = addMissingGuards(doc);
    return { unguarded: unguardedMarkers(doc).map((at) => lineOf(doc, at)), repaired: repaired.text, added: repaired.added };
  }
  if (!SELECTION_OPS.includes(input.op)) return UNSUPPORTED;
  const { select } = input;
  if (typeof doc !== "string" || typeof select !== "string") return { error: "invalid_input" };
  const at = doc.indexOf(select);
  if (at < 0) return { error: "selection_not_found" };
  const point = input.point === true;
  const range = { start: at, end: point ? at : at + select.length };
  if (input.op === "write-comment" || input.op === "write-suggestion") {
    const { token } = input;
    if (typeof token !== "string") return { error: "invalid_input" };
    if (input.op === "write-comment") return { text: addComment(doc, range, token).text };
    if (typeof input.with !== "string") return { error: "invalid_input" };
    return { text: addSuggestion(doc, range, input.with, token).text };
  }
  if (input.op === "anchor") {
    const r = anchorRange(doc, range);
    return point ? { offset: r.start } : { text: doc.slice(r.start, r.end) };
  }
  const r = suggestionRange(doc, range);
  return { text: doc.slice(r.start, r.end) };
}

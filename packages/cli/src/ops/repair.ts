// SPDX-License-Identifier: MIT
/**
 * `repair`: add the guards a document's markers are missing (spec 4.6 and
 * spec 5, rules 7 and 8), and change nothing else.
 */
import { placement } from "@aquamark/core";
import { readDocument, refuseUnsupportedDocument, toActor, treePath, writeDocument, type ActorInput, type Workspace } from "./workspace.js";

export interface RepairOptions {
  /** The document, relative to the root. */
  doc: string;
  actor: ActorInput;
}

/** The result of `repair`. It reports counts only, never text. */
export interface RepairResult {
  /** The document, relative to the root. */
  doc: string;
  /** Guards added: one before each marker that begins a line's content with text after it and had none. */
  guardsAdded: number;
  /** True when the document's text was changed. */
  documentChanged: boolean;
}

/**
 * Add a guard (`&#8288;`) before every marker of a document that needs one
 * and has none, whoever wrote it. Nothing else in the document changes and
 * no thread line is written. A document with no missing guard is left
 * untouched. Refuses without an actor, with `unsupported_document` for a file
 * whose name ends in `.mdx` (spec 3), and with `stale_document` when the
 * document changed after it was read (spec 8.5).
 */
export async function repair(ws: Workspace, options: RepairOptions): Promise<RepairResult> {
  toActor(options.actor);
  const doc = treePath(options.doc);
  refuseUnsupportedDocument(doc);
  const text = await readDocument(ws, doc);
  const fixed = placement.addMissingGuards(text);
  if (fixed.added > 0) await writeDocument(ws, doc, text, fixed.text);
  return { doc, guardsAdded: fixed.added, documentChanged: fixed.added > 0 };
}

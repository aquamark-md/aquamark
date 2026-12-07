// SPDX-License-Identifier: MIT
/**
 * The commands write exactly what @aquamark/core writes. Every conformance
 * case that writes markers (placement `write-comment` and `write-suggestion`)
 * and every markers case that accepts, rejects or removes a thread runs
 * through core directly and through the command applied to an editor state.
 * Both must give the same text, or the same refusal.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AquaMarkError, markers, placement } from "@aquamark/core";
import { EditorState, type Extension } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  acceptSuggestion,
  addComment,
  addSuggestion,
  aquamark,
  isRefusal,
  rejectSuggestion,
  removeThread,
  type CommandResult,
} from "../src/index.js";

const CASES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../conformance/cases");

/**
 * Cases that cannot match, by folder name, with the reason. Every such case
 * is listed here, never skipped silently. There are none.
 */
const CANNOT_MATCH: Record<string, string> = {};

interface Case {
  name: string;
  input: Record<string, unknown>;
}

function load(area: string): Case[] {
  const dir = path.join(CASES, area);
  return fs
    .readdirSync(dir)
    .filter((d) => fs.existsSync(path.join(dir, d, "input.json")))
    .sort()
    .map((d) => ({ name: `${area}/${d}`, input: JSON.parse(fs.readFileSync(path.join(dir, d, "input.json"), "utf8")) as Record<string, unknown> }));
}

/** An editor state holding `doc` exactly: a document with CR LF line breaks keeps them. */
function stateFor(doc: string): EditorState {
  const ext: Extension[] = [aquamark()];
  if (doc.includes("\r\n")) ext.push(EditorState.lineSeparator.of("\r\n"));
  const state = EditorState.create({ doc, extensions: ext });
  return state;
}

/** What core gives: the new text, or the error code it refused with. */
function viaCore(fn: () => string | null): { text: string } | { refused: string } {
  try {
    const text = fn();
    return text === null ? { refused: "nothing_to_change" } : { text };
  } catch (err) {
    if (err instanceof AquaMarkError) return { refused: err.code };
    throw err;
  }
}

/** What the command gives, applied to the state. */
function viaCommand(state: EditorState, result: CommandResult): { text: string } | { refused: string } {
  if (isRefusal(result)) return { refused: result.refused };
  const next = state.update(result).state;
  return { text: next.sliceDoc(0, next.doc.length) };
}

const placementCases = load("placement").filter((c) => c.input.op === "write-comment" || c.input.op === "write-suggestion");
const markerCases = load("markers").filter((c) => Array.isArray(c.input.query) && c.input.query.length > 0);

describe("conformance placement cases through the commands", () => {
  it("finds cases", () => {
    expect(placementCases.length).toBeGreaterThan(0);
  });

  it.each(placementCases.map((c) => [c.name, c] as const))("%s", (name, c) => {
    const { doc, select, token } = c.input as { doc: string; select: string; token: string };
    const at = doc.indexOf(select);
    expect(at).toBeGreaterThanOrEqual(0);
    const range = { start: at, end: c.input.point === true ? at : at + select.length };
    // Offsets in a conformance case are string offsets; the editor counts a CR LF as one position.
    const state = stateFor(doc);
    const toPos = (o: number): number => o - (doc.slice(0, o).match(/\r\n/g)?.length ?? 0);
    const editorRange = { from: toPos(range.start), to: toPos(range.end) };
    let core;
    let mine;
    if (c.input.op === "write-comment") {
      core = viaCore(() => placement.addComment(doc, range, token).text);
      mine = viaCommand(state, addComment(state, editorRange, token));
    } else {
      const replacement = c.input.with as string;
      core = viaCore(() => placement.addSuggestion(doc, range, replacement, token).text);
      mine = viaCommand(state, addSuggestion(state, editorRange, replacement, token));
    }
    if (name in CANNOT_MATCH) {
      expect(mine).not.toEqual(core);
      return;
    }
    expect(mine).toEqual(core);
    // Core is the reference: it agrees with the case's expectation.
    const expected = JSON.parse(fs.readFileSync(path.join(CASES, name, "expected.json"), "utf8")) as { text?: string; error?: string };
    expect(core).toEqual(expected.error !== undefined ? { refused: expected.error } : { text: expected.text });
  });
});

describe("conformance markers cases through the commands", () => {
  const runs = markerCases.flatMap((c) =>
    (c.input.query as string[]).flatMap((token) =>
      (["accept", "reject", "remove"] as const).map((op) => [`${c.name} ${op} ${token}`, c, token, op] as const),
    ),
  );

  it("finds cases", () => {
    expect(markerCases.length).toBeGreaterThan(0);
    expect(runs.length).toBeGreaterThan(0);
  });

  it.each(runs)("%s", (name, c, token, op) => {
    const text = c.input.text as string;
    const state = stateFor(text);
    const core = viaCore(() => markers[op](text, token));
    const command = { accept: acceptSuggestion, reject: rejectSuggestion, remove: removeThread }[op];
    const mine = viaCommand(state, command(state, token));
    expect(mine).toEqual(core);
    const expected = JSON.parse(fs.readFileSync(path.join(CASES, c.name, "expected.json"), "utf8")) as Record<string, Record<string, string | null>>;
    const want = expected[op]?.[token];
    expect(core).toEqual(want === null || want === undefined ? { refused: "nothing_to_change" } : { text: want });
  });
});

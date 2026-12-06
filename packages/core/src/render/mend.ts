// SPDX-License-Identifier: MIT
/**
 * Mending table breaks after an agent's edit.
 *
 * A table runs on into the next line unless a blank line or another block
 * ends it, so a paragraph written directly under a table reads as one more
 * row. A junction is such a meeting point: a table's last line followed by a
 * line without an unescaped pipe that nothing else ends the table before, or
 * by the header of another table. Junctions the edit created get one blank
 * line. Junctions the user already had stay as written:
 *
 * - a junction whose line break lies outside the agent's text is kept when the
 *   old document had a junction at the same line break;
 * - a junction whose line break lies inside the agent's text is kept when the
 *   text the agent replaced held a junction between the same two whole lines
 *   (the agent moved it).
 */
import type { AgentEdit } from "../types.js";
import { hasUnescapedPipe, scanBlocks, type LineSeg, type TableBlock } from "./blocks.js";

interface Junction {
  /** Offset of the line break that ends the table's last line. */
  nl: number;
  /** The two whole source lines that meet. */
  pair: string;
  /** Container prefix of the table's lines. */
  prefix: string;
}

function lineText(doc: string, l: LineSeg): string {
  return doc.slice(l.lineStart, l.lineEnd);
}

function junction(doc: string, a: LineSeg, b: LineSeg): Junction {
  return { nl: a.lineEnd, pair: `${lineText(doc, a)}\n${lineText(doc, b)}`, prefix: a.prefix };
}

/** Every junction in a document, and the number of tables. */
export function junctions(doc: string): { junctions: Junction[]; tables: number } {
  const out: Junction[] = [];
  let prev: LineSeg | null = null;
  let tables = 0;
  for (const block of scanBlocks(doc).blocks) {
    if (block.kind !== "table") {
      prev = null;
      continue;
    }
    tables++;
    const t: TableBlock = block;
    if (t.split && prev) out.push(junction(doc, prev, t.header));
    const lines = [t.header, t.delim, ...t.rows];
    for (let k = 2; k < lines.length; k++) {
      if (!hasUnescapedPipe(lines[k]!.text)) {
        out.push(junction(doc, lines[k - 1]!, lines[k]!));
        break;
      }
    }
    prev = lines[lines.length - 1]!;
  }
  return { junctions: out, tables };
}

export function mend(edit: AgentEdit): { text: string; tables: number } {
  const { before, replaced, agent, after } = edit;
  const doc = before + agent + after;
  const old = before + replaced + after;
  const a0 = before.length;
  const a1 = a0 + agent.length;
  const delta = replaced.length - agent.length;

  const oldJ = junctions(old).junctions;
  const oldBreaks = new Set(oldJ.map((j) => j.nl));
  const movedPairs = new Set(oldJ.filter((j) => j.nl >= a0 && j.nl < a0 + replaced.length).map((j) => j.pair));

  const now = junctions(doc);
  const inserts: { at: number; text: string }[] = [];
  for (const j of now.junctions) {
    let keep: boolean;
    if (j.nl < a0) keep = oldBreaks.has(j.nl);
    else if (j.nl >= a1) keep = oldBreaks.has(j.nl + delta);
    else keep = movedPairs.has(j.pair);
    if (keep) continue;
    const brk = doc[j.nl] === "\r" ? "\r\n" : "\n";
    inserts.push({ at: j.nl + brk.length, text: j.prefix.trimEnd() + brk });
  }

  let text = doc;
  for (const ins of inserts.sort((x, y) => y.at - x.at)) {
    text = text.slice(0, ins.at) + ins.text + text.slice(ins.at);
  }
  return { text, tables: inserts.length === 0 ? now.tables : junctions(text).tables };
}

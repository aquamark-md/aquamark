// SPDX-License-Identifier: MIT
/**
 * The command the conformance runner drives for this implementation.
 *
 *   node dist/conformance/adapter.js           one JSON object on stdin, one on stdout
 *   node dist/conformance/adapter.js --batch   JSON Lines in, JSON Lines out, in order
 *
 * Errors are reported by class only, never with document text.
 */
import { NotImplementedError, AquaMarkError } from "../types.js";
import { UNSUPPORTED, type CaseInput, type Handler } from "./protocol.js";
import { handle as markers } from "../markers/conformance.js";
import { handle as placement } from "../placement/conformance.js";
import { handle as threads } from "../threads/conformance.js";
import { handle as recipes } from "../recipes/conformance.js";
import { handle as links } from "../links/conformance.js";
import { handle as render } from "../render/conformance.js";

/** Which module answers each area. */
const AREAS: Record<string, Handler> = {
  markers,
  placement,
  threads,
  sidecar: threads,
  "recipe-blocks": recipes,
  "recipe-schedules": recipes,
  "recipe-runs": recipes,
  "recipe-due": recipes,
  links,
  "markdown-extensions": render,
  "math-delimiters": render,
  "chart-policy": render,
  "table-breaks": render,
};

export async function answer(raw: string): Promise<unknown> {
  let input: CaseInput;
  try {
    input = JSON.parse(raw) as CaseInput;
  } catch {
    return { error: "invalid_input" };
  }
  const handler = AREAS[input.area];
  if (!handler) return UNSUPPORTED;
  try {
    return await handler(input);
  } catch (err) {
    if (err instanceof NotImplementedError) return UNSUPPORTED;
    if (err instanceof AquaMarkError) return { error: err.code };
    return { error: err instanceof Error ? err.name : "unknown" };
  }
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

async function main(): Promise<void> {
  const text = await readStdin();
  if (process.argv.includes("--batch")) {
    const out: string[] = [];
    for (const line of text.split("\n")) {
      if (line.trim() === "") continue;
      out.push(JSON.stringify(await answer(line)));
    }
    process.stdout.write(out.join("\n") + (out.length ? "\n" : ""));
  } else {
    process.stdout.write(JSON.stringify(await answer(text)) + "\n");
  }
}

await main();

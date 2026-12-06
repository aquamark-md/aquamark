// SPDX-License-Identifier: MIT
/** Conformance handler for the areas this module owns. */
import { UNSUPPORTED, type CaseInput } from "../conformance/protocol.js";
import { alerts, checkChart, footnotes, mathSpans, mendTableBreaks, tableTasks } from "./index.js";

function str(input: CaseInput, key: string): string {
  const v = input[key];
  return typeof v === "string" ? v : "";
}

export function handle(input: CaseInput): unknown {
  switch (input.op) {
    case "extensions": {
      const markdown = str(input, "markdown");
      const want = Array.isArray(input.want) ? input.want : [];
      const out: Record<string, unknown> = {};
      if (want.includes("alerts")) out.alerts = alerts(markdown);
      if (want.includes("footnotes")) out.footnotes = footnotes(markdown);
      return out;
    }
    case "table-tasks": {
      const tables = tableTasks(str(input, "markdown"));
      return { cells: tables[0] ?? [] };
    }
    case "math":
      return { spans: mathSpans(str(input, "markdown")).map((s) => ({ kind: s.kind, tex: s.tex })) };
    case "chart": {
      const check = checkChart(str(input, "source"));
      if (check.ok) return { ok: true };
      const out: Record<string, unknown> = { ok: false, violation: check.violation };
      if (check.line !== undefined) out.line = check.line;
      if (check.column !== undefined) out.column = check.column;
      return out;
    }
    case "mend":
      return mendTableBreaks({
        before: str(input, "before"),
        replaced: str(input, "replaced"),
        agent: str(input, "agent"),
        after: str(input, "after"),
      });
    default:
      return UNSUPPORTED;
  }
}

// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { threads } from "@aquamark/core";
import { authorLabel, threadsForPanel } from "../src/model";

const C = "Vb7RwQe40mTz";
const S = "Qq1Qq1Qq1Qq1";
const D = "Dd2Dd2Dd2Dd2";
const ORPHAN = "Oo3Oo3Oo3Oo3";
const DOC = [
  `The fair opens on the <!--mica:c:${C}-->first Saturday<!--/mica:c:${C}--> of April.`,
  `Stalls cost <!--mica:s-:${S}-->40<!--/mica:s:${S}--><!--mica:s+:${S}-->45<!--/mica:s:${S}--> a day.`,
  `Lost marker <!--mica:c:${ORPHAN}--> here.`,
  "",
].join("\n");

function l(id: string, thread: string, kind: string, extra: Record<string, unknown> = {}, actor: Record<string, unknown> = { name: "Tomas Reyes" }): string {
  return JSON.stringify({ id, thread, kind, ts: `2026-11-01T10:00:${id.slice(-2)}Z`, actor, ...extra });
}

const FILE = [
  l("aaaaaaaaaa01", C, "anchor", { quote: "first Saturday", heading: "", shape: "comment" }),
  l("aaaaaaaaaa02", C, "comment", { body: "Which hall?" }),
  l("aaaaaaaaaa03", C, "comment", { body: "Hall B." }, { name: "Ines Okafor", via: "desk-agent", id: "u-17" }),
  l("aaaaaaaaaa04", C, "edit", { of: "aaaaaaaaaa03", body: "Hall B, upstairs." }),
  l("aaaaaaaaaa05", C, "resolve"),
  l("aaaaaaaaaa06", S, "anchor", { quote: "40", heading: "", shape: "replace" }),
  l("aaaaaaaaaa07", D, "anchor", { quote: "Old line", heading: "Food", shape: "delete" }),
  l("aaaaaaaaaa08", D, "reject", { shape: "delete" }),
  l("aaaaaaaaaa09", D, "resolve"),
  l("aaaaaaaaaa10", C, "vote", { score: 1 }),
  "not json",
  "",
].join("\n");

describe("threadsForPanel", () => {
  it("builds every thread with status, anchoring, texts, names as written and actions", () => {
    const m = threadsForPanel(threads.fold(FILE), DOC);
    expect(m.skipped).toBe(1);
    expect(m.unknown).toBe(1);
    expect(m.orphans).toBe(1);
    expect(m.threads.map((t) => t.token)).toEqual([C, S, D]);
    const [c, s, d] = m.threads;
    expect(c).toMatchObject({ status: "resolved", anchored: true, shape: "comment", text: "first Saturday", suggestion: null, actions: ["reply", "reopen"] });
    expect(c?.comments).toEqual([
      { id: "aaaaaaaaaa02", name: "Tomas Reyes", via: null, ts: "2026-11-01T10:00:02Z", body: "Which hall?", edited: false },
      { id: "aaaaaaaaaa03", name: "Ines Okafor", via: "desk-agent", ts: "2026-11-01T10:00:03Z", body: "Hall B, upstairs.", edited: true },
    ]);
    expect(s).toMatchObject({
      status: "open",
      anchored: true,
      shape: "replace",
      suggestion: { kind: "replace", deleted: "40", inserted: "45" },
      actions: ["reply", "resolve", "accept", "reject"],
    });
    expect(d).toMatchObject({ status: "rejected", anchored: false, shape: "delete", suggestion: null, quote: "Old line", heading: "Food", actions: ["reply", "reopen"] });
  });

  it("lists threads known only from markers, after the sidecar's, as open", () => {
    const m = threadsForPanel(threads.fold(""), DOC);
    expect(m.threads.map((t) => [t.token, t.status, t.anchored, t.comments.length])).toEqual([
      [C, "open", true, 0],
      [S, "open", true, 0],
    ]);
  });

  it("labels authors as written, with via, and nothing that reads as verified", () => {
    expect(authorLabel({ name: "Ines Okafor", via: null })).toBe("Ines Okafor");
    expect(authorLabel({ name: "Ines Okafor", via: "desk-agent" })).toBe("Ines Okafor via desk-agent");
    const m = threadsForPanel(threads.fold(FILE), DOC);
    expect(JSON.stringify(m)).not.toMatch(/verified/i);
  });
});

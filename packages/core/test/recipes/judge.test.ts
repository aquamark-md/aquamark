// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { findRecipe, judgeRun, parseRecipe, runPolicy, withoutNewMarkers, type JudgedFile } from "../../src/recipes/index.js";
import type { RunPolicy } from "../../src/types.js";

const policyOf = (extra: string): RunPolicy => {
  const r = parseRecipe(findRecipe(`\`\`\`mica-recipe\nevery: day\nby: 09:00\n${extra}---\nRefresh the table.\n\`\`\`\n`)!);
  if (!r.ok) throw new Error(r.reason);
  return runPolicy(r.recipe);
};

const DOC = "teams/orbit/status.md";
const RECIPE = "```mica-recipe\nevery: day\nby: 09:00\n---\nRefresh the table.\n```\n";
const STATUS = `# Orbit status\n\n${RECIPE}\nThe build is green.\n`;
const SIDECAR = "teams/orbit/.mica/k3J9qzPl2Xa1";
const MANIFEST = JSON.stringify({ aquamark: "0.1", key: "k3J9qzPl2Xa1", document: "status.md" });
const LINE = '{"id":"Hc81KxwQ0pZr","thread":"q7Lw2RtY9pXa","kind":"comment","ts":"2026-05-02T09:14:00Z","actor":{"name":"Ines Okafor"},"body":"Still green?"}\n';

const file = (text: string): JudgedFile => ({ hash: `h:${text}`, text });
const tree = (files: Record<string, string>): Map<string, JudgedFile> => new Map(Object.entries(files).map(([p, t]) => [p, file(t)]));

const base: Record<string, string> = {
  [DOC]: STATUS,
  "teams/orbit/plan.md": "# Plan\n",
  [`${SIDECAR}/manifest.json`]: MANIFEST,
  [`${SIDECAR}/comments/comments.jsonl`]: LINE,
};

const judge = (policy: RunPolicy, changes: Record<string, string | null>, outside = [] as { path: string; change: "created" | "changed" | "deleted" }[]) => {
  const after = { ...base };
  for (const [p, t] of Object.entries(changes)) {
    if (t === null) delete after[p];
    else after[p] = t;
  }
  return judgeRun({ policy, document: DOC, before: tree(base), after: tree(after), outside });
};

const verdict = (v: ReturnType<typeof judgeRun>): string => (v.ok ? v.outcome : v.violation);

describe("judgeRun", () => {
  const doc = policyOf("");
  const folder = policyOf("scope: folder\n");
  const suggest = policyOf("changes: suggest\n");

  it("finds nothing to change when no file changed", () => {
    expect(judge(doc, {})).toEqual({ ok: true, outcome: "nothing_to_change", changed: [], created: [] });
  });

  it("accepts an edit of the document itself", () => {
    expect(judge(doc, { [DOC]: STATUS.replace("green", "red") })).toEqual({ ok: true, outcome: "done", changed: [DOC], created: [] });
  });

  it("refuses an edit of another document under scope doc", () => {
    expect(verdict(judge(doc, { "teams/orbit/plan.md": "# Plan\n\nMore.\n" }))).toBe("outside_scope");
  });

  it("allows creating up to three documents under scope folder, in the folder or one level down", () => {
    const three = { "teams/orbit/a.md": "A\n", "teams/orbit/b.md": "B\n", "teams/orbit/notes/c.md": "C\n" };
    expect(judge(folder, three)).toMatchObject({ ok: true, outcome: "done", created: ["teams/orbit/a.md", "teams/orbit/b.md", "teams/orbit/notes/c.md"] });
    expect(verdict(judge(folder, { ...three, "teams/orbit/d.md": "D\n" }))).toBe("create_limit");
  });

  it("refuses creating any document under scope doc", () => {
    expect(judge(doc, { "teams/orbit/new.md": "New\n" })).toMatchObject({ ok: false, violation: "outside_scope", path: "teams/orbit/new.md" });
  });

  it("refuses changing a file that is not a document, even in scope", () => {
    expect(verdict(judge(folder, { "teams/orbit/chart.png": "png" }))).toBe("outside_scope");
  });

  it("refuses deleting, moving or renaming", () => {
    expect(verdict(judge(folder, { "teams/orbit/plan.md": null }))).toBe("forbidden_action");
    expect(verdict(judge(folder, { "teams/orbit/plan.md": null, "teams/orbit/plan-2.md": "# Plan\n" }))).toBe("forbidden_action");
  });

  it("refuses changing, removing or adding a recipe block", () => {
    expect(verdict(judge(doc, { [DOC]: STATUS.replace("09:00", "10:00") }))).toBe("recipe_change");
    expect(verdict(judge(doc, { [DOC]: STATUS.replace(RECIPE, "") }))).toBe("recipe_change");
    expect(verdict(judge(folder, { "teams/orbit/plan.md": `# Plan\n\n${RECIPE}` }))).toBe("recipe_change");
    expect(verdict(judge(folder, { "teams/orbit/new.md": RECIPE }))).toBe("recipe_change");
  });

  it("allows appending to the document's comment file", () => {
    const more = LINE.replace("Hc81KxwQ0pZr", "Jd92LywR1qAs");
    expect(judge(doc, { [`${SIDECAR}/comments/comments.jsonl`]: LINE + more })).toMatchObject({ ok: true, outcome: "done" });
  });

  it("refuses rewriting a comment file or a manifest", () => {
    expect(verdict(judge(doc, { [`${SIDECAR}/comments/comments.jsonl`]: LINE.replace("Still", "Is it") }))).toBe("sidecar_rewritten");
    expect(verdict(judge(doc, { [`${SIDECAR}/manifest.json`]: MANIFEST.replace("status.md", "plan.md") }))).toBe("outside_scope");
    expect(verdict(judge(doc, { [`${SIDECAR}/manifest.json`]: MANIFEST + "\n" }))).toBe("sidecar_rewritten");
  });

  it("allows creating the document's sidecar, and refuses a sidecar for another document", () => {
    const fresh = "teams/orbit/.mica/Zx81";
    const own = { [`${fresh}/manifest.json`]: MANIFEST.replace("k3J9qzPl2Xa1", "Zx81"), [`${fresh}/comments/comments.jsonl`]: LINE };
    expect(judge(doc, own)).toMatchObject({ ok: true, outcome: "done" });
    const other = { [`${fresh}/manifest.json`]: MANIFEST.replace("status.md", "plan.md"), [`${fresh}/comments/comments.jsonl`]: LINE };
    expect(verdict(judge(doc, other))).toBe("outside_scope");
    expect(verdict(judge(doc, { [`${fresh}/comments/comments.jsonl`]: LINE }))).toBe("outside_scope");
  });

  it("refuses changes the caller saw outside the files it copied", () => {
    expect(verdict(judge(folder, {}, [{ path: "teams/other/x.md", change: "created" }]))).toBe("outside_scope");
    expect(verdict(judge(folder, {}, [{ path: "teams/other/x.md", change: "deleted" }]))).toBe("forbidden_action");
  });

  it("under changes: suggest, accepts new suggestions and comments and refuses a direct edit", () => {
    const sug = STATUS.replace("green", "<!--mica:s-:Ab12Cd34Ef-->green<!--/mica:s:Ab12Cd34Ef--><!--mica:s+:Ab12Cd34Ef-->red<!--/mica:s:Ab12Cd34Ef-->");
    expect(judge(suggest, { [DOC]: sug })).toMatchObject({ ok: true, outcome: "done" });
    const comment = STATUS.replace("The build", "<!--mica:c:Gh56Ij78Kl-->The build<!--/mica:c:Gh56Ij78Kl-->");
    expect(judge(suggest, { [DOC]: comment })).toMatchObject({ ok: true, outcome: "done" });
    expect(verdict(judge(suggest, { [DOC]: STATUS.replace("green", "red") }))).toBe("direct_edit_in_suggest_mode");
    expect(verdict(judge(suggest, { [DOC]: sug.replace("The build", "Our build") }))).toBe("direct_edit_in_suggest_mode");
  });

  it("reports the first broken limit in the documented order, with a count", () => {
    const v = judge(doc, { "teams/orbit/plan.md": null, [DOC]: STATUS.replace("09:00", "10:00"), "teams/orbit/x.md": "x" });
    expect(v).toMatchObject({ ok: false, violation: "forbidden_action", path: "teams/orbit/plan.md", count: 3 });
  });
});

describe("withoutNewMarkers", () => {
  it("takes a new suggestion's guard with it", () => {
    const old = "# Plan\n\nShip on Friday.\n";
    const now = "# Plan\n\n&#8288;<!--mica:s+:Zz12Cd34Ef-->Then ship.<!--/mica:s:Zz12Cd34Ef-->Ship on Friday.\n";
    expect(withoutNewMarkers(old, now)).toBe(old);
  });

  it("rejects only the suggestions that are new", () => {
    const old = "A <!--mica:s+:Ab12Cd34Ef-->kept<!--/mica:s:Ab12Cd34Ef--> b.";
    const now = old.replace(" b.", " <!--mica:s+:Zz12Cd34Ef-->new<!--/mica:s:Zz12Cd34Ef-->b.");
    expect(withoutNewMarkers(old, now)).toBe(old);
  });
});

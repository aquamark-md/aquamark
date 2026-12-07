// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it } from "vitest";
import { markers, threads } from "@aquamark/core";
import * as ops from "../src/ops/index.js";
import { run, sandbox, type Sandbox } from "./helpers.js";

const DOC = "# Plan\n\nThe deposit is due on 14 May. We meet in the north office.\n\nSee `{++not this++}` in code.\n";

let sb: Sandbox;
afterEach(() => sb?.cleanup());

function mintFrom(prefix: string): (doc: string) => string {
  let n = 0;
  return () => `${prefix}${String(++n).padStart(8, "0")}`;
}

describe("convert", () => {
  it("round-trips a suggestion and a comment: same text, same shapes", async () => {
    sb = sandbox({ "plans/Plan.md": DOC });
    const s = (await run(sb, ["suggest", "add", "plans/Plan.md", "--quote", "14 May", "--with", "21 May", "--body", "Moved.", "--actor", "Priya Raman"])).stdout.trim();
    const c = (await run(sb, ["comments", "add", "plans/Plan.md", "--quote", "north office", "--body", "Which floor?", "--actor", "Ines Okafor"])).stdout.trim();
    const marked = sb.read("plans/Plan.md");
    await run(sb, ["comments", "reply", "plans/Plan.md", "--thread", c, "--body", "Second.", "--actor", "Tomas Lind"]);

    const to = await run(sb, ["convert", "plans/Plan.md", "--to", "criticmarkup"]);
    expect(to.code).toBe(0);
    expect(to.stdout).toBe(
      "# Plan\n\nThe deposit is due on {~~14 May~>21 May~~}{>>Moved.<<}. We meet in the {==north office==}{>>Which floor?<<}{>>Second.<<}.\n\nSee `{++not this++}` in code.\n",
    );
    expect(sb.read("plans/Plan.md")).toBe(marked);

    sb.write("plans/Critic.md", to.stdout);
    const from = await run(sb, ["convert", "plans/Critic.md", "--from", "criticmarkup", "--actor", "Ola Brandt", "--via", "import-agent", "--json"]);
    expect(from.code, from.stderr).toBe(0);
    const result = JSON.parse(from.stdout) as ops.FromCriticResult;
    expect(result.threads.map((t) => [t.shape, t.comments])).toEqual([
      ["replace", ["Moved."]],
      ["comment", ["Which floor?", "Second."]],
    ]);
    const back = sb.read("plans/Critic.md");
    expect(markers.strip(back)).toBe(markers.strip(marked));
    const [ns, nc] = result.threads.map((t) => t.token) as [string, string];
    expect(markers.shape(back, ns)).toEqual(markers.shape(marked, s));
    expect(markers.accept(back, ns)).toBe(markers.accept(marked, s)?.replaceAll(c, nc));

    const list = JSON.parse((await run(sb, ["comments", "list", "plans/Critic.md", "--json"])).stdout) as ops.ListResult;
    expect(list.threads.map((t) => [t.shape, t.comments.map((x) => x.body), t.comments[0]!.actor])).toEqual([
      ["replace", ["Moved."], { name: "Ola Brandt", via: "import-agent" }],
      ["comment", ["Which floor?", "Second."], { name: "Ola Brandt", via: "import-agent" }],
    ]);
    expect(list.threads[0]!.anchor).toMatchObject({ quote: "14 May", heading: "Plan", shape: "replace" });
  });

  it("converts every construct from CriticMarkup, leaving code alone", () => {
    const text = "A {++new++} b {--old--} c {~~x~>y~~} d {==this==}{>>Why?<<} e {>>Point.<<}{>>Reply.<<}.\n\n```\n{++code++}\n```\n";
    const r = ops.fromCritic(text, mintFrom("Tok"));
    expect(r.threads.map((t) => [t.shape, t.comments])).toEqual([
      ["insert", []],
      ["delete", []],
      ["replace", []],
      ["comment", ["Why?"]],
      ["point", ["Point.", "Reply."]],
    ]);
    expect(markers.strip(r.text)).toBe("A new b old c xy d this e .\n\n```\n{++code++}\n```\n");
    const back = ops.toCritic(r.text, threads.fold(""));
    expect(back.text).toBe("A {++new++} b {--old--} c {~~x~>y~~} d {==this==} e .\n\n```\n{++code++}\n```\n");
  });

  it("guards markers that begin a line when converting, and drops guards when converting back", () => {
    const text = "One.\n{~~Draft~>Final~~} figures.\n- {++New ++}rolls\nSay {==this==} inline.\n";
    const r = ops.fromCritic(text, mintFrom("Tok"));
    const [rep, ins, com] = r.threads.map((t) => t.token);
    expect(r.text).toBe(
      `One.\n&#8288;<!--mica:s-:${rep}-->Draft<!--/mica:s:${rep}--><!--mica:s+:${rep}-->Final<!--/mica:s:${rep}--> figures.\n` +
        `- &#8288;<!--mica:s+:${ins}-->New <!--/mica:s:${ins}-->rolls\nSay <!--mica:c:${com}-->this<!--/mica:c:${com}--> inline.\n`,
    );
    expect(ops.toCritic(r.text, threads.fold("")).text).toBe("One.\n{~~Draft~>Final~~} figures.\n- {++New ++}rolls\nSay {==this==} inline.\n");
  });

  it("refuses nested constructs, and leaves an unclosed one as text", () => {
    expect(() => ops.fromCritic("a {++b {--c--} d++} e\n", mintFrom("Tok"))).toThrow(expect.objectContaining({ code: "critic_nesting" }));
    expect(() => ops.fromCritic("a {~~b~~} e\n", mintFrom("Tok"))).toThrow(expect.objectContaining({ code: "critic_malformed" }));
    const r = ops.fromCritic("a {++b and no end\n", mintFrom("Tok"));
    expect(r).toMatchObject({ text: "a {++b and no end\n", threads: [], unclosed: 1 });
  });

  it("reports what CriticMarkup cannot carry", () => {
    const doc =
      "Keep <!--mica:c:Outer00001-->all <!--mica:s+:Inner00001-->new <!--/mica:s:Inner00001-->text<!--/mica:c:Outer00001--> and <!--mica:c:Lonely0001--> this.\n";
    const lines = [
      { thread: "Outer00001", body: "On all." },
      { thread: "Inner00001", body: "Add it." },
      { thread: "Detached01", body: "Old." },
    ]
      .map((l, i) => JSON.stringify({ id: `line${i}abcdefgh`, thread: l.thread, kind: "comment", ts: "2026-11-01T10:00:00Z", actor: { name: "A" }, body: l.body }) + "\n")
      .join("");
    const r = ops.toCritic(doc, threads.fold(lines));
    expect(r.text).toBe("Keep {>>On all.<<}all {++new ++}{>>Add it.<<}text and  this.\n");
    expect(r.lost).toEqual({ detachedThreads: 1, orphanMarkers: 1, highlights: 1, unsupported: 0, delimiterConflicts: 0 });
  });

  it("writes --output as a new file and never over an existing one", async () => {
    sb = sandbox({ "plans/Plan.md": DOC, "plans/Taken.md": "mine\n" });
    let r = await run(sb, ["convert", "plans/Plan.md", "--to", "critic", "--output", "plans/Out.md", "--actor", "A"]);
    expect([r.code, r.stdout]).toEqual([0, "plans/Out.md\n"]);
    expect(sb.read("plans/Out.md")).toBe(DOC);
    r = await run(sb, ["convert", "plans/Plan.md", "--to", "critic", "--output", "plans/Taken.md", "--actor", "A"]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("[exists]");
    sb.write("plans/In.md", "Say {++hello++}.\n");
    r = await run(sb, ["convert", "plans/In.md", "--from", "critic", "--output", "plans/Imported.md", "--actor", "A"]);
    expect(r.code).toBe(0);
    expect(sb.read("plans/In.md")).toBe("Say {++hello++}.\n");
    expect(markers.strip(sb.read("plans/Imported.md"))).toBe("Say hello.\n");
  });

  it("accepts critic as a short form of criticmarkup, in both directions", async () => {
    sb = sandbox({ "plans/Plan.md": DOC, "plans/In.md": "Say {++hello++}.\n" });
    const long = await run(sb, ["convert", "plans/Plan.md", "--to", "criticmarkup", "--json"]);
    const short = await run(sb, ["convert", "plans/Plan.md", "--to", "critic", "--json"]);
    expect([long.code, short.code]).toEqual([0, 0]);
    expect(short.stdout).toBe(long.stdout);
    const from = await run(sb, ["convert", "plans/In.md", "--from", "critic", "--actor", "Ola Brandt"]);
    expect(from.code, from.stderr).toBe(0);
    expect(markers.strip(sb.read("plans/In.md"))).toBe("Say hello.\n");
    expect(sb.read("plans/In.md")).toContain("<!--mica:s+:");
  });

  it("names criticmarkup in its usage messages and help", async () => {
    sb = sandbox({ "plans/Plan.md": DOC });
    const neither = await run(sb, ["convert", "plans/Plan.md"]);
    expect(neither.code).toBe(2);
    expect(neither.stderr).toContain("criticmarkup");
    const other = await run(sb, ["convert", "plans/Plan.md", "--to", "html"]);
    expect(other.stderr).toContain("criticmarkup");
    const help = await run(sb, ["--help"]);
    expect(help.stdout).toContain("--to criticmarkup");
    expect(help.stdout).toContain("--from criticmarkup");
  });

  it("refuses an unknown format or both directions with exit 2", async () => {
    sb = sandbox({ "plans/Plan.md": DOC });
    expect((await run(sb, ["convert", "plans/Plan.md", "--to", "html"])).code).toBe(2);
    expect((await run(sb, ["convert", "plans/Plan.md", "--to", "criticmarkup", "--from", "criticmarkup", "--actor", "A"])).code).toBe(2);
    expect((await run(sb, ["convert", "plans/Plan.md", "--to", "Critic"])).code).toBe(2);
    expect((await run(sb, ["convert", "plans/Plan.md"])).code).toBe(2);
  });
});

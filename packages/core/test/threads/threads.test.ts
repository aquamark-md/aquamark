// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { AquaMarkError, type FileStore, type ThreadLine } from "../../src/index.js";
import {
  CLAIM_TTL,
  LIMITS,
  activeClaim,
  appendLine,
  claimEnd,
  claimHolder,
  codePointLength,
  createLine,
  createSidecar,
  ensureSidecar,
  findSidecar,
  fold,
  isClaimLive,
  mayAnswer,
  memoryStore,
  mergeCopies,
  moveDocument,
  normalizePath,
  parseLines,
  parseManifest,
  parseTimestamp,
  readThreads,
  serializeLine,
  sidecarPaths,
  utf8Length,
  validateLine,
} from "../../src/threads/index.js";

const ANA = { name: "Ana Lindqvist" };
const TOKEN = "Th1x9Kq2Lm";

function comment(id: string, body: string, ts = "2026-03-14T09:00:00Z"): ThreadLine {
  return { id, thread: TOKEN, kind: "comment", ts, actor: ANA, body };
}

/** A store that records which paths were read. */
function spied(files: Record<string, string>): FileStore & { reads: string[] } {
  const inner = memoryStore(files);
  const reads: string[] = [];
  return {
    ...inner,
    reads,
    async readText(p) {
      reads.push(p);
      return inner.readText(p);
    },
  };
}

async function rejectsWith(p: Promise<unknown>, code: string): Promise<AquaMarkError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(AquaMarkError);
    expect((err as AquaMarkError).code).toBe(code);
    return err as AquaMarkError;
  }
  throw new Error(`expected ${code}`);
}

describe("lines", () => {
  it("creates a line with a minted id and a UTC time, base keys first", () => {
    const line = createLine({ thread: TOKEN, kind: "comment", actor: ANA, body: "Hello" }, new Date(Date.UTC(2026, 2, 14, 9, 0, 0, 250)));
    expect(line.id).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(line.ts).toBe("2026-03-14T09:00:00.250Z");
    expect(Object.keys(line)).toEqual(["id", "thread", "kind", "ts", "actor", "body"]);
    expect(validateLine(line)).toEqual([]);
  });

  it("mints ids from the random source it is given", () => {
    const zeros = createLine({ thread: TOKEN, kind: "resolve", actor: ANA }, undefined, (n) => new Uint8Array(n));
    expect(zeros.id).toBe("AAAAAAAAAAAA");
    const ff = createLine({ thread: TOKEN, kind: "resolve", actor: ANA }, undefined, (n) => new Uint8Array(n).fill(255));
    expect(ff.id).toBe("------------");
  });

  it("keeps a given id and time", () => {
    const line = createLine({ id: "given00001", ts: "2026-01-01T00:00:00Z", thread: TOKEN, kind: "reopen", actor: ANA });
    expect(line.id).toBe("given00001");
    expect(line.ts).toBe("2026-01-01T00:00:00Z");
  });

  it("serializes to one physical line, unknown keys kept", () => {
    const text = serializeLine({ ...comment("cAna000001", "two\nlines here"), extra: { a: 1 } });
    expect(text.endsWith("\n")).toBe(true);
    expect(text.slice(0, -1).includes("\n")).toBe(false);
    expect(parseLines(text)[0]).toMatchObject({ ok: true, line: { body: "two\nlines here", extra: { a: 1 } } });
  });

  it("reports why each physical line was skipped, with its index", () => {
    const text = ["{", "[]", '{"id":"x"}', JSON.stringify({ ...comment("cAna000002", "ok"), ts: 5 }), JSON.stringify(comment("cAna000003", "x".repeat(4001)))].join("\n");
    expect(parseLines(text).map((p) => (p.ok ? "ok" : `${p.index}:${p.error}`))).toEqual([
      "0:invalid_json",
      "1:not_object",
      "2:missing_key",
      "3:bad_key_type",
      "4:too_long",
    ]);
  });

  it("never puts the text of a malformed line into a fold result", () => {
    const secret = "Confidential plan for the Zarvotel pitch";
    const result = fold(`${secret}\n{"id": "${secret}"\n`);
    expect(result.skipped).toBe(2);
    expect(JSON.stringify(result)).not.toContain("Zarvotel");
  });

  it("counts characters as code points", () => {
    expect(codePointLength("a\u{1F600}b")).toBe(3);
    expect(codePointLength("\ud800")).toBe(1);
    expect(utf8Length("aé€\u{1F600}")).toBe(1 + 2 + 3 + 4);
  });

  it("parses RFC 3339 UTC times and refuses impossible ones", () => {
    expect(parseTimestamp("2024-02-29T00:00:00Z")).not.toBeNull();
    expect(parseTimestamp("2023-02-29T00:00:00Z")).toBeNull();
    expect(parseTimestamp("2026-12-31T23:59:60Z")).not.toBeNull();
    expect(parseTimestamp("0099-01-01T00:00:00Z")?.seconds).toBe(new Date(0).setUTCFullYear(99, 0, 1) / 1000);
    expect(parseTimestamp("2026-03-14T09:00:00.500Z")).toEqual({ seconds: Date.UTC(2026, 2, 14, 9) / 1000, fraction: "5" });
  });
});

describe("merge and claims", () => {
  it("merges conflict copies by id in time order", () => {
    const a = serializeLine(comment("bbbbbbbbbb", "b", "2026-03-14T09:00:01Z"));
    const b = serializeLine(comment("aaaaaaaaaa", "a", "2026-03-14T09:00:02Z"));
    expect(mergeCopies(a + b, b)).toBe(a + b);
    expect(mergeCopies(b, a)).toBe(a + b);
  });

  it("finds the earliest live claim and who may answer", () => {
    const tom = { name: "Tomas Brekke", via: "review-agent" };
    const text = [
      comment("cAna000010", "Question?"),
      { id: "kTom000010", thread: TOKEN, kind: "claim", ts: "2026-03-14T09:05:00Z", actor: tom, of: "cAna000010", ttl_s: 60 },
    ]
      .map((l) => serializeLine(l as ThreadLine))
      .join("");
    const thread = fold(text).threads[0]!;
    const during = new Date("2026-03-14T09:05:30Z");
    const after = new Date("2026-03-14T09:06:00Z");
    const ida = { name: "Ida Okafor", via: "desk-agent" };
    expect(activeClaim(thread, "cAna000010", during)?.id).toBe("kTom000010");
    expect(mayAnswer(thread, "cAna000010", tom, during)).toBe(true);
    expect(mayAnswer(thread, "cAna000010", ida, during)).toBe(false);
    // A claim never holds back a person (an actor without via).
    expect(mayAnswer(thread, "cAna000010", ANA, during)).toBe(true);
    expect(activeClaim(thread, "cAna000010", after)).toBeNull();
    expect(mayAnswer(thread, "cAna000010", ida, after)).toBe(true);
  });
});

describe("claim holders", () => {
  const tom = { name: "Tomas Brekke", via: "review-agent" };
  const ida = { name: "Ida Okafor", via: "desk-agent" };
  const line = (o: Record<string, unknown>): string => serializeLine({ thread: TOKEN, ...o } as unknown as ThreadLine);
  const claim = (id: string, ts: string, actor: typeof tom, ttl_s: unknown = 1800): string =>
    line({ id, kind: "claim", ts, actor, of: "cAna000030", ttl_s });
  const threadOf = (...lines: string[]): ReturnType<typeof fold>["threads"][number] =>
    fold(serializeLine(comment("cAna000030", "Agents, please answer.")) + lines.join("")).threads[0]!;
  const at = (hms: string): Date => new Date(`2026-03-14T${hms}Z`);

  it("gives the earliest live claim, ties broken by id, and when it ends", () => {
    const t = threadOf(claim("kTom000030", "2026-03-14T09:05:00Z", tom), claim("kIda000030", "2026-03-14T09:05:00Z", ida));
    expect(claimHolder(t, "cAna000030", at("09:10:00"))).toEqual({ claim: t.claims[1], until: "2026-03-14T09:35:00Z" });
    expect(mayAnswer(t, "cAna000030", ida, at("09:10:00"))).toBe(true);
    expect(mayAnswer(t, "cAna000030", tom, at("09:10:00"))).toBe(false);
    expect(claimHolder(t, "cAna000030", at("09:35:00"))).toBeNull();
    expect(claimHolder(t, "cAnother000", at("09:10:00"))).toBeNull();
  });

  it("is live from its ts, not before, and keeps a fraction of a second in its end", () => {
    const t = threadOf(claim("kTom000031", "2026-03-14T09:05:00.250Z", tom, 60));
    const c = t.claims[0]!;
    expect(isClaimLive(t, c, new Date("2026-03-14T09:05:00.249Z"))).toBe(false);
    expect(isClaimLive(t, c, new Date("2026-03-14T09:05:00.250Z"))).toBe(true);
    expect(isClaimLive(t, c, new Date("2026-03-14T09:06:00.249Z"))).toBe(true);
    expect(isClaimLive(t, c, new Date("2026-03-14T09:06:00.250Z"))).toBe(false);
    expect(claimEnd(t, c)).toBe("2026-03-14T09:06:00.25Z");
  });

  it("ends at a release by its own actor or at its own actor's next comment, whichever comes first", () => {
    const k = claim("kTom000032", "2026-03-14T09:05:00Z", tom);
    const release = (id: string, ts: string, actor: typeof tom): string => line({ id, kind: "release", ts, actor, of: "kTom000032" });
    const reply = (id: string, ts: string, actor: typeof tom): string => line({ id, kind: "comment", ts, actor, body: "A draft." });
    expect(claimEnd(threadOf(k), threadOf(k).claims[0]!)).toBe("2026-03-14T09:35:00Z");
    let t = threadOf(k, release("rIda000032", "2026-03-14T09:06:00Z", ida), release("rTom000032", "2026-03-14T09:20:00Z", tom));
    expect(claimEnd(t, t.claims[0]!)).toBe("2026-03-14T09:20:00Z");
    t = threadOf(k, reply("cIda000032", "2026-03-14T09:06:00Z", ida), reply("cTom000032", "2026-03-14T09:12:00Z", tom));
    expect(claimEnd(t, t.claims[0]!)).toBe("2026-03-14T09:12:00Z");
    // A comment by its actor before the claim does not end it.
    t = threadOf(reply("cTom000033", "2026-03-14T09:01:00Z", tom), k);
    expect(claimEnd(t, t.claims[0]!)).toBe("2026-03-14T09:35:00Z");
  });

  it("hands over to the next live claim when the holder's claim ends", () => {
    const t = threadOf(claim("kTom000034", "2026-03-14T09:05:00Z", tom, 300), claim("kIda000034", "2026-03-14T09:06:00Z", ida));
    expect(activeClaim(t, "cAna000030", at("09:09:59"))?.id).toBe("kTom000034");
    expect(claimHolder(t, "cAna000030", at("09:10:00"))).toEqual({ claim: t.claims[1], until: "2026-03-14T09:36:00Z" });
  });

  it("treats a ttl_s outside 1 to 86400, or an invalid ts, as no claim", () => {
    expect(CLAIM_TTL).toEqual({ min: 1, max: 86400, default: 1800 });
    for (const ttl of [0, -1, 1.5, 86401]) {
      const t = threadOf(claim("kTom000035", "2026-03-14T09:05:00Z", tom, ttl));
      expect(claimEnd(t, t.claims[0]!), String(ttl)).toBeNull();
      expect(claimHolder(t, "cAna000030", at("09:06:00"))).toBeNull();
    }
    const t = threadOf(claim("kTom000036", "2026-03-14 09:05:00Z", tom));
    expect(isClaimLive(t, t.claims[0]!, at("09:06:00"))).toBe(false);
    const base = { id: "kTom000037", thread: TOKEN, kind: "claim", ts: "2026-03-14T09:05:00Z", actor: tom, of: "cAna000030" };
    expect(validateLine({ ...base, ttl_s: 86400 } as ThreadLine)).toEqual([]);
    expect(validateLine({ ...base, ttl_s: 86401 } as ThreadLine)).toEqual([{ key: "ttl_s", problem: "bad_format" }]);
  });
});

describe("release lines", () => {
  it("folds release lines into the thread, and checks that one names a claim", () => {
    const tom = { name: "Tomas Brekke", via: "review-agent" };
    const claim = { id: "kTom000020", thread: TOKEN, kind: "claim", ts: "2026-03-14T09:05:00Z", actor: tom, of: "cAna000020", ttl_s: 60 };
    const release = { id: "rTom000020", thread: TOKEN, kind: "release", ts: "2026-03-14T09:05:10Z", actor: tom, of: "kTom000020" };
    const text = [comment("cAna000020", "Question?"), claim, release].map((l) => serializeLine(l as ThreadLine)).join("");
    const result = fold(text);
    expect(result.unknown).toBe(0);
    expect(result.threads[0]!.releases.map((r) => [r.id, r.of])).toEqual([["rTom000020", "kTom000020"]]);
    expect(validateLine(release as ThreadLine)).toEqual([]);
    const { of: _of, ...noOf } = release;
    expect(validateLine(noOf as ThreadLine)).toEqual([{ key: "of", problem: "missing" }]);
  });
});

describe("paths and manifests", () => {
  it("normalizes paths and refuses to climb above the root", () => {
    expect(normalizePath("a/./b//c")).toBe("a/b/c");
    expect(normalizePath("a/../b")).toBe("b");
    expect(normalizePath("")).toBe("");
    for (const p of ["../x", "a/../../x", "/etc/x"]) expect(() => normalizePath(p)).toThrow(expect.objectContaining({ code: "outside" }));
    for (const p of ["a\\b", "a\0b"]) expect(() => normalizePath(p)).toThrow(expect.objectContaining({ code: "invalid_path" }));
  });

  it("builds sidecar paths and refuses keys that are not keys", () => {
    expect(sidecarPaths("docs/Plan.md", "k1")).toEqual({
      key: "k1",
      dir: "docs/.mica/k1",
      manifestPath: "docs/.mica/k1/manifest.json",
      commentsPath: "docs/.mica/k1/comments/comments.jsonl",
    });
    expect(sidecarPaths("Plan.md", "k1").dir).toBe(".mica/k1");
    for (const key of ["", ".", "..", "a/b", "x".repeat(129)]) {
      expect(() => sidecarPaths("Plan.md", key)).toThrow(expect.objectContaining({ code: "invalid_key" }));
    }
  });

  it("refuses manifests whose document is a path", () => {
    const m = (document: unknown) => JSON.stringify({ aquamark: "0.1", key: "k", document });
    expect(parseManifest(m("Plan.md"))?.document).toBe("Plan.md");
    for (const bad of ["", ".", "..", "a/b.md", "a\\b.md", 3]) expect(parseManifest(m(bad))).toBeNull();
    expect(parseManifest("nope")).toBeNull();
  });
});

describe("sidecars in a store", () => {
  it("creates a sidecar with a random key on first need, then finds it", async () => {
    const store = memoryStore({ "Notes.md": "# Notes\n" });
    const ref = await ensureSidecar(store, "Notes.md");
    expect(ref.key).toMatch(/^[A-Za-z0-9_-]{12}$/);
    expect(JSON.parse((await store.readText(ref.manifestPath))!)).toEqual({ aquamark: "0.1", key: ref.key, document: "Notes.md" });
    expect(await ensureSidecar(store, "Notes.md")).toEqual(ref);
    await rejectsWith(createSidecar(store, "Notes.md", ref.key), "sidecar_exists");
  });

  it("repairs the manifest of a sidecar found by token", async () => {
    const files = {
      "Notes.md": `We ship <!--mica:c:${TOKEN}-->in May<!--/mica:c:${TOKEN}-->.\n`,
      ".mica/kOld0000001/manifest.json": JSON.stringify({ aquamark: "0.1", key: "kOld0000001", document: "Old.md" }),
      ".mica/kOld0000001/comments/comments.jsonl": serializeLine(comment("cAna000020", "Hi")),
    };
    const store = memoryStore(files);
    expect(await findSidecar(store, "Notes.md")).toMatchObject({ status: "found", via: "token", repairManifest: true });
    await ensureSidecar(store, "Notes.md");
    expect(await findSidecar(store, "Notes.md")).toMatchObject({ status: "found", via: "manifest" });
  });

  it("refuses to write when the sidecar is ambiguous, naming no content", async () => {
    const m = (key: string) => JSON.stringify({ aquamark: "0.1", key, document: "Notes.md" });
    const store = memoryStore({ "Notes.md": "x", ".mica/kA00000001/manifest.json": m("kA00000001"), ".mica/kB00000001/manifest.json": m("kB00000001") });
    const before = store.files();
    const err = await rejectsWith(ensureSidecar(store, "Notes.md"), "ambiguous_sidecar");
    expect(err.message).toBe("2 sidecars qualify");
    await rejectsWith(moveDocument(store, "Notes.md", "Other.md"), "ambiguous_sidecar");
    expect(store.files()).toEqual(before);
  });

  it("checks the size of comments.jsonl before reading it", async () => {
    const ref = sidecarPaths("Notes.md", "k1");
    const big = " ".repeat(LIMITS.fileBytes) + "\n";
    const store = spied({ [ref.commentsPath]: big });
    await rejectsWith(readThreads(store, ref), "file_too_large");
    expect(await appendLine(store, ref, comment("cAna000030", "Hi"))).toEqual({ ok: false, error: "file_too_large", attempts: 0 });
    expect(store.reads).toEqual([]);
  });

  it("reads a missing comments file as no threads, and appends to create it", async () => {
    const store = memoryStore();
    const ref = sidecarPaths("Notes.md", "k1");
    expect(await readThreads(store, ref)).toEqual({ threads: [], skipped: 0, unknown: 0 });
    const line = comment("cAna000040", "First");
    expect(await appendLine(store, ref, line)).toEqual({ ok: true, line, attempts: 1 });
    expect((await readThreads(store, ref)).threads[0]?.comments[0]?.body).toBe("First");
  });

  it("refuses an invalid line without writing", async () => {
    const store = memoryStore();
    const ref = sidecarPaths("Notes.md", "k1");
    const bad = { ...comment("cAna000050", "x"), ts: "2026-03-14T09:00:00+01:00" };
    expect(await appendLine(store, ref, bad)).toEqual({ ok: false, error: "invalid_line", attempts: 0 });
    expect(store.files()).toEqual({});
  });
});

describe("memoryStore", () => {
  it("lists folders, moves them and refuses to overwrite", async () => {
    const store = memoryStore({ "a/b/c.txt": "1", "a/d.txt": "2", "e.txt": "3" });
    expect(await store.list("")).toEqual(["a", "e.txt"]);
    expect(await store.list("a")).toEqual(["b", "d.txt"]);
    expect(await store.list("missing")).toBeNull();
    expect(await store.isDirectory("a/b")).toBe(true);
    expect(await store.size("a/d.txt")).toBe(1);
    expect(await store.size("a")).toBeNull();
    await store.rename("a/b", "f/g");
    expect(store.files()).toEqual({ "f/g/c.txt": "1", "a/d.txt": "2", "e.txt": "3" });
    await rejectsWith(store.rename("e.txt", "a/d.txt"), "exists");
    await rejectsWith(store.rename("nope", "x"), "not_found");
    await rejectsWith(store.readText("../e.txt"), "outside");
    await rejectsWith(store.writeText("a", "x"), "is_directory");
  });
});

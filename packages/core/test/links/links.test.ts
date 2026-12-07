// SPDX-License-Identifier: MIT
import { describe, expect, it } from "vitest";
import { findLinks, resolveLink, sections, slugify, treeFromStore, treeHost, type ResolveContext } from "../../src/links/index.js";
import { AquaMarkError, type FileStore, type Tree } from "../../src/types.js";

/** A small in-memory store: files by path; folders are implied by the paths. */
function testStore(files: Record<string, string>): FileStore {
  const data = new Map(Object.entries(files));
  const isDir = (path: string): boolean => {
    if (path === "") return true;
    for (const key of data.keys()) if (key.startsWith(`${path}/`)) return true;
    return false;
  };
  return {
    readText: async (path) => data.get(path) ?? null,
    size: async (path) => (data.has(path) ? new TextEncoder().encode(data.get(path)!).length : null),
    writeText: async (path, text) => void data.set(path, text),
    appendText: async (path, text) => void data.set(path, (data.get(path) ?? "") + text),
    list: async (dir) => {
      if (!isDir(dir)) return null;
      const prefix = dir === "" ? "" : `${dir}/`;
      const names = new Set<string>();
      for (const key of data.keys()) if (key.startsWith(prefix)) names.add(key.slice(prefix.length).split("/")[0]!);
      return [...names];
    },
    isDirectory: async (path) => isDir(path),
    rename: async () => {
      throw new Error("not needed");
    },
  };
}

const tree: Tree = {
  root: "root",
  folders: [
    { id: "f_a", name: "alpha", parent: "root" },
    { id: "f_b", name: "beta", parent: "f_a" },
  ],
  docs: [
    { id: "d_home", name: "Home.md", folder: "root", content: "# Home\n\n## Setup steps\n\n```\nx\n```\n" },
    { id: "d_note", name: "Note.md", folder: "f_a" },
    { id: "d_deep", name: "Deep.md", folder: "f_b", content: "Title\n=====\n" },
  ],
};
const inAlpha: ResolveContext = { tree, sourceFolder: "f_a" };

function only(markdown: string) {
  const links = findLinks(markdown);
  expect(links).toHaveLength(1);
  return links[0]!;
}

describe("findLinks", () => {
  it("finds each form with its offsets and raw text", () => {
    const md = "See [one](01.md), [[Plan|the plan]] and <https://example.com/a>.";
    const links = findLinks(md);
    expect(links.map((l) => [l.kind, l.raw, md.slice(l.start, l.end)])).toEqual([
      ["path", "[one](01.md)", "[one](01.md)"],
      ["wiki", "[[Plan|the plan]]", "[[Plan|the plan]]"],
      ["external", "<https://example.com/a>", "<https://example.com/a>"],
    ]);
  });

  it("ignores links in code spans, fenced code, indented code and HTML comments", () => {
    const md = [
      "Text `[a](a.md)` more ``[[b]]``.",
      "",
      "```",
      "[c](c.md)",
      "```",
      "",
      "~~~~ text",
      "[[d]]",
      "~~~~",
      "",
      "    [e](e.md)",
      "",
      "<!--mica:c:Tok3nAbc12-->kept<!--/mica:c:Tok3nAbc12--> <!-- [f](f.md) -->",
      "[g](g.md)",
    ].join("\n");
    expect(findLinks(md).map((l) => l.raw)).toEqual(["[g](g.md)"]);
  });

  it("does not treat a code fence inside a block quote as ending at a top-level line", () => {
    const md = "> ```\n> [a](a.md)\n> ```\n\n[b](b.md)\n";
    expect(findLinks(md).map((l) => l.raw)).toEqual(["[b](b.md)"]);
  });

  it("splits path destinations into key, target and fragment", () => {
    const link = only("[x](<../My Folder/Some Doc.md#part-two> \"title\")");
    expect(link).toMatchObject({
      kind: "path",
      key: "<../My Folder/Some Doc.md#part-two>",
      target: "../My Folder/Some Doc.md",
      fragment: "part-two",
    });
    expect(only("[x](./a%20b.md)").target).toBe("a b.md");
  });

  it("reads wiki links with headings, aliases and escaped pipes", () => {
    expect(only("[[Plan#Next Steps|later]]")).toMatchObject({ kind: "wiki", key: "[[Plan#Next Steps]]", target: "Plan", fragment: "Next Steps" });
    expect(only("| [[Plan\\|alias]] |")).toMatchObject({ kind: "wiki", key: "[[Plan]]", target: "Plan" });
    expect(only("[[#Local heading]]")).toMatchObject({ kind: "same_doc", fragment: "Local heading" });
  });

  it("classifies host id links, schemes, anchors and reference links", () => {
    expect(only("[p](mica://doc/abc123#goals)")).toMatchObject({ kind: "id", target: "abc123", fragment: "goals", key: "mica://doc/abc123#goals" });
    expect(only("[m](mailto:someone@example.com)")).toMatchObject({ kind: "unsupported", unsupported: "scheme" });
    expect(only("<someone@example.com>")).toMatchObject({ kind: "unsupported", unsupported: "scheme" });
    expect(only('<a href="x.md">x</a>')).toMatchObject({ kind: "unsupported", unsupported: "html_anchor" });
    expect(only("[x][ref]")).toMatchObject({ kind: "unsupported", unsupported: "reference_link" });
    expect(only("[x][]")).toMatchObject({ kind: "unsupported", unsupported: "reference_link" });
    expect(only("[shortcut]\n\n[shortcut]: https://example.com/")).toMatchObject({ kind: "unsupported", unsupported: "reference_link" });
  });

  it("does not report plain brackets, task boxes, footnotes or images", () => {
    expect(findLinks("- [ ] task\n- [x] done\n\nA note[^1] and ![pic](pic.png).\n\n[^1]: More.")).toEqual([]);
  });

  it("finds bare http, https and host id URLs, leaving out trailing punctuation", () => {
    const links = findLinks("Visit https://example.com/a_(b). Or mica://doc/x9, then.");
    expect(links.map((l) => [l.kind, l.raw])).toEqual([
      ["external", "https://example.com/a_(b)"],
      ["id", "mica://doc/x9"],
    ]);
  });

  it("respects backslash escapes", () => {
    expect(findLinks("\\[not](a.md) and \\[\\[nor]]")).toEqual([]);
  });
});

describe("slugify", () => {
  it("slugs the rendered text", () => {
    expect(slugify("Install & Run (fast)")).toBe("install--run-fast");
    expect(slugify("The **big** [plan](https://example.com) `v2`")).toBe("the-big-plan-v2");
    expect(slugify("Snake_case_name")).toBe("snake_case_name");
    expect(slugify("_Emphasis_ and __strong__ words")).toBe("emphasis-and-strong-words");
    expect(slugify("A lone _private name")).toBe("a-lone-_private-name");
    expect(slugify("Code `a_b_` here")).toBe("code-a_b_-here");
    expect(slugify("Escaped \\_under\\_")).toBe("escaped-_under_");
  });

  it("drops markers and other HTML, and keeps non-ASCII letters", () => {
    expect(slugify("<!--mica:c:Tok3nAbc12-->Résumé<!--/mica:c:Tok3nAbc12--> <em>notes</em>")).toBe("résumé-notes");
    expect(slugify("Ünïcode — 日本語 ✓")).toBe("ünïcode--日本語-");
  });

  it("decodes entities before slugging", () => {
    expect(slugify("Fish &amp; Chips &#38; more")).toBe("fish--chips--more");
  });
});

describe("sections", () => {
  it("numbers code blocks under the nearest heading", () => {
    const md = "```\na\n```\n\n# Install\n\n~~~\nb\n~~~\n\n```js\nc\n```\n\n## Next\n\n```\nd\n```\n";
    expect(sections(md)).toEqual([
      { kind: "code", line: 1, fragment: "code-1" },
      { kind: "heading", line: 5, fragment: "install" },
      { kind: "code", line: 7, fragment: "install/code-1" },
      { kind: "code", line: 11, fragment: "install/code-2" },
      { kind: "heading", line: 15, fragment: "next" },
      { kind: "code", line: 17, fragment: "next/code-1" },
    ]);
  });

  it("reads setext headings, ignores headings in code and indented code blocks", () => {
    const md = "Big Title\n=========\n\n```\n# not a heading\n```\n\n    ```\n    not a fence\n    ```\n\nSmaller\n---\n";
    expect(sections(md)).toEqual([
      { kind: "heading", line: 1, fragment: "big-title" },
      { kind: "code", line: 4, fragment: "big-title/code-1" },
      { kind: "heading", line: 12, fragment: "smaller" },
    ]);
  });

  it("does not let a repeat collide with a heading that already ends in a number", () => {
    const md = "# A\n\n# A-1\n\n# A\n\n# A\n";
    expect(sections(md).map((s) => s.fragment)).toEqual(["a", "a-1", "a-2", "a-3"]);
  });

  it("closes a fence only with a run as long as the opening one", () => {
    const md = "````\n```\n# inside\n````\n# Outside\n";
    expect(sections(md).map((s) => s.fragment)).toEqual(["code-1", "outside"]);
  });

  it("treats an unclosed fence as running to the end", () => {
    expect(sections("```\n# no\n").map((s) => s.fragment)).toEqual(["code-1"]);
  });

  it("handles CRLF line endings", () => {
    expect(sections("# One\r\n\r\n```\r\nx\r\n```\r\n")).toEqual([
      { kind: "heading", line: 1, fragment: "one" },
      { kind: "code", line: 3, fragment: "one/code-1" },
    ]);
  });
});

describe("resolveLink", () => {
  it("reports host id links as needs_host without a host, and resolves them with one", () => {
    const link = only("[h](mica://doc/d_home#setup-steps)");
    expect(resolveLink(link, inAlpha)).toEqual({ status: "needs_host" });
    expect(resolveLink(link, { ...inAlpha, host: treeHost(tree) })).toEqual({ status: "resolved", docId: "d_home", fragment: "setup-steps" });
    expect(resolveLink(only("[h](mica://doc/nope)"), { ...inAlpha, host: treeHost(tree) })).toEqual({ status: "broken" });
  });

  it("resolves relative paths, climbing and descending", () => {
    expect(resolveLink(only("[h](../Home.md#setup-steps/code-1)"), inAlpha)).toEqual({ status: "resolved", docId: "d_home", fragment: "setup-steps/code-1" });
    expect(resolveLink(only("[d](beta/Deep.md#title)"), inAlpha)).toEqual({ status: "resolved", docId: "d_deep", fragment: "title" });
    expect(resolveLink(only("[d](beta/../Note.md)"), inAlpha)).toEqual({ status: "resolved", docId: "d_note", fragment: null });
    expect(resolveLink(only("[d](/alpha/Note.md)"), { tree, sourceFolder: "f_b" })).toMatchObject({ docId: "d_note" });
    expect(resolveLink(only("[o](../../Home.md)"), inAlpha)).toEqual({ status: "outside" });
    expect(resolveLink(only("[o](beta)"), inAlpha)).toEqual({ status: "broken" });
    expect(resolveLink(only("[o](beta/)"), inAlpha)).toEqual({ status: "broken" });
  });

  it("checks fragments only when the content is known", () => {
    expect(resolveLink(only("[n](Note.md#anything)"), inAlpha)).toEqual({ status: "resolved", docId: "d_note", fragment: "anything" });
    expect(resolveLink(only("[h](../Home.md#nowhere)"), inAlpha)).toEqual({ status: "section_unknown", docId: "d_home", fragment: null });
    expect(resolveLink(only("[h](../Home.md#Setup-Steps)"), inAlpha)).toMatchObject({ status: "resolved", fragment: "setup-steps" });
  });

  it("resolves a path to a file that is not a Markdown document, without checking its fragment", () => {
    const withFiles: Tree = {
      ...tree,
      files: [
        { id: "x_mdx", name: "Intro.mdx", folder: "f_a" },
        { id: "x_png", name: "Chart One.png", folder: "f_b" },
        { id: "x_bare", name: "Note", folder: "f_a" },
        { id: "x_up1", name: "Logo.svg", folder: "root" },
        { id: "x_up2", name: "logo.svg", folder: "root" },
      ],
    };
    const ctx: ResolveContext = { tree: withFiles, sourceFolder: "f_a" };
    expect(resolveLink(only("[i](Intro.mdx)"), ctx)).toEqual({ status: "resolved", docId: "x_mdx", fragment: null });
    expect(resolveLink(only("[i](Intro.mdx#anything)"), ctx)).toEqual({ status: "resolved", docId: "x_mdx", fragment: "anything" });
    expect(resolveLink(only("[i](intro.MDX#a%20b)"), ctx)).toEqual({ status: "resolved", docId: "x_mdx", fragment: "a b" });
    expect(resolveLink(only("[c](beta/Chart%20One.png#)"), ctx)).toEqual({ status: "resolved", docId: "x_png", fragment: null });
    expect(resolveLink(only("[c](<beta/Chart One.png>)"), ctx)).toEqual({ status: "resolved", docId: "x_png", fragment: null });
    // The extension is part of the name: `Note` names the bare file, not `Note.md`.
    expect(resolveLink(only("[n](Note)"), ctx)).toEqual({ status: "resolved", docId: "x_bare", fragment: null });
    expect(resolveLink(only("[n](Note.md)"), ctx)).toEqual({ status: "resolved", docId: "d_note", fragment: null });
    // An exact match wins; two case-insensitive matches are ambiguous.
    expect(resolveLink(only("[l](../logo.svg)"), ctx)).toEqual({ status: "resolved", docId: "x_up2", fragment: null });
    expect(resolveLink(only("[l](../LOGO.svg)"), ctx)).toEqual({ status: "ambiguous" });
    expect(resolveLink(only("[m](Missing.png)"), ctx)).toEqual({ status: "broken" });
    expect(resolveLink(only("[o](../../Intro.mdx)"), ctx)).toEqual({ status: "outside" });
    // Fragments on Markdown documents are still checked.
    expect(resolveLink(only("[h](../Home.md#nowhere)"), ctx)).toEqual({ status: "section_unknown", docId: "d_home", fragment: null });
    // Wiki links name Markdown documents only.
    expect(resolveLink(only("[[Intro.mdx]]"), ctx)).toEqual({ status: "broken" });
    expect(resolveLink(only("[[Intro]]"), ctx)).toEqual({ status: "broken" });
    expect(resolveLink(only("[[Note]]"), ctx)).toEqual({ status: "resolved", docId: "d_note", fragment: null });
  });

  it("matches wiki names anywhere, with an optional folder path", () => {
    expect(resolveLink(only("[[deep#Title]]"), inAlpha)).toEqual({ status: "resolved", docId: "d_deep", fragment: "title" });
    expect(resolveLink(only("[[alpha/beta/Deep]]"), inAlpha)).toMatchObject({ docId: "d_deep" });
    expect(resolveLink(only("[[gamma/Deep]]"), inAlpha)).toEqual({ status: "broken" });
  });

  it("reports same-document, external and unsupported links as such", () => {
    expect(resolveLink(only("[s](#setup-steps)"), inAlpha)).toEqual({ status: "same_doc", sameDoc: "setup-steps" });
    expect(resolveLink(only("[[#Setup Steps]]"), inAlpha)).toEqual({ status: "same_doc", sameDoc: "setup-steps" });
    expect(resolveLink(only("[e](https://example.com/)"), inAlpha)).toEqual({ status: "external" });
    expect(resolveLink(only("[f](ftp://example.com/)"), inAlpha)).toEqual({ status: "unsupported", unsupported: "scheme" });
  });
});

describe("treeFromStore", () => {
  const store = testStore({
    "Home.md": "# Home\n",
    "notes/Plan.md": "# Plan\n",
    "notes/.mica/k3J9qzPl2Xa1/manifest.json": "{}",
    "notes/.mica/k3J9qzPl2Xa1/Hidden.md": "# no\n",
    "notes/image.png": "binary",
    "notes/deeper/Ideas.md": "# Ideas\n",
  });

  it("lists folders, documents and other files with ids equal to paths, skipping sidecars", async () => {
    const t = await treeFromStore(store);
    expect(t).toEqual({
      root: "",
      folders: [
        { id: "notes", name: "notes", parent: "" },
        { id: "notes/deeper", name: "deeper", parent: "notes" },
      ],
      docs: [
        { id: "Home.md", name: "Home.md", folder: "" },
        { id: "notes/Plan.md", name: "Plan.md", folder: "notes" },
        { id: "notes/deeper/Ideas.md", name: "Ideas.md", folder: "notes/deeper" },
      ],
      files: [{ id: "notes/image.png", name: "image.png", folder: "notes" }],
    });
  });

  it("lists files that are not Markdown documents by name and never reads one, even with content", async () => {
    const files = {
      "Guide.md": "# Guide\n",
      "Upper.MD": "# Upper\n",
      "Page.mdx": "# Page\n",
      "LICENSE": "terms",
      "Other.markdown": "# Other\n",
      "img/logo.png": "binary",
    };
    const inner = testStore(files);
    const read: string[] = [];
    const spy: FileStore = { ...inner, readText: async (path) => (read.push(path), inner.readText(path)) };
    const t = await treeFromStore(spy, "", true);
    expect(read.sort()).toEqual(["Guide.md", "Upper.MD"]);
    expect(t.docs.map((d) => d.id)).toEqual(["Guide.md", "Upper.MD"]);
    expect(t.files).toEqual([
      { id: "LICENSE", name: "LICENSE", folder: "" },
      { id: "Other.markdown", name: "Other.markdown", folder: "" },
      { id: "Page.mdx", name: "Page.mdx", folder: "" },
      { id: "img/logo.png", name: "logo.png", folder: "img" },
    ]);
    const link = (md: string) => resolveLink(only(md), { tree: t, sourceFolder: "" });
    expect(link("[p](Page.mdx#page)")).toEqual({ status: "resolved", docId: "Page.mdx", fragment: "page" });
    expect(link("[l](img/logo.png)")).toEqual({ status: "resolved", docId: "img/logo.png", fragment: null });
    expect(link("[g](Guide.md#nowhere)")).toEqual({ status: "section_unknown", docId: "Guide.md", fragment: null });
  });

  it("reads content on request, from a sub-root, and resolves against the result", async () => {
    const t = await treeFromStore(store, "notes", true);
    expect(t.root).toBe("notes");
    expect(t.docs.find((d) => d.id === "notes/Plan.md")?.content).toBe("# Plan\n");
    const r = resolveLink(only("[i](deeper/Ideas.md#ideas)"), { tree: t, sourceFolder: "notes" });
    expect(r).toEqual({ status: "resolved", docId: "notes/deeper/Ideas.md", fragment: "ideas" });
    expect(resolveLink(only("[i](../Home.md)"), { tree: t, sourceFolder: "notes" })).toEqual({ status: "outside" });
  });

  it("refuses a root that is not a folder", async () => {
    await expect(treeFromStore(store, "missing")).rejects.toBeInstanceOf(AquaMarkError);
  });
});

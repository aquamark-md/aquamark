// SPDX-License-Identifier: MIT
// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { decodeEntities, folderPath, isWebLink, renderPreview, type PreviewContext } from "../src/app/preview.js";

function ctx(over: Partial<PreviewContext> = {}): PreviewContext {
  return { path: "notes/Launch.md", readImage: async () => null, openDocument: () => {}, ...over };
}

function render(md: string, over: Partial<PreviewContext> = {}): HTMLElement {
  return renderPreview(md, ctx(over)).root;
}

describe("preview: untrusted documents", () => {
  it("shows raw HTML as text and never creates its elements", () => {
    const root = render('Hi <img src=x onerror="alert(1)"> there\n\n<script>alert(2)</script>\n\n<iframe src="https://example.invalid"></iframe>\n');
    expect(root.querySelector("script, iframe, img")).toBeNull();
    expect(root.textContent).toContain("<script>alert(2)</script>");
    expect(root.textContent).toContain('<img src=x onerror="alert(1)">');
    for (const el of root.querySelectorAll("*")) {
      for (const attr of el.getAttributeNames()) expect(attr.startsWith("on")).toBe(false);
    }
  });

  it("leaves out HTML comments and markers", () => {
    const root = render("The launch moves to &#8288;<!--mica:c:q7Lw2RtY9pXa-->May<!--/mica:c:q7Lw2RtY9pXa-->.\n\n<!-- a note -->\n");
    expect(root.textContent).toBe("The launch moves to May.");
  });

  it("opens web links in a new tab with no opener or referrer", () => {
    const a = render("[site](https://example.com/a)").querySelector("a");
    expect(a?.getAttribute("href")).toBe("https://example.com/a");
    expect(a?.getAttribute("target")).toBe("_blank");
    expect(a?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("never links a script or data address", () => {
    const root = render("[x](javascript:alert(1)) [y](data:text/html,hi) [z](vbscript:x)");
    expect(root.querySelector("a")).toBeNull();
    expect(root.textContent).toContain("x");
  });

  it("opens a Markdown document of the folder in the app", () => {
    const open = vi.fn();
    const a = render("[plan](../plans/Q1.md#goals)", { openDocument: open }).querySelector("a");
    expect(a?.dataset.path).toBe("plans/Q1.md");
    a?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(open).toHaveBeenCalledWith("plans/Q1.md");
  });

  it("does not link outside the folder or to a host id", () => {
    const root = render("[up](../../../etc/passwd.md) [host](mica://doc/abc)");
    expect(root.querySelector("a")).toBeNull();
  });

  it("loads images only from the folder, through storage, as blob addresses", async () => {
    const reads: string[] = [];
    const created: string[] = [];
    URL.createObjectURL = vi.fn(() => {
      created.push("blob:x");
      return "blob:x";
    });
    URL.revokeObjectURL = vi.fn();
    const r = renderPreview("![chart](img/a.png) ![remote](https://example.com/b.png) ![data](data:image/png;base64,AA==) ![page](doc.html)", {
      ...ctx(),
      readImage: async (p) => {
        reads.push(p);
        return new Uint8Array([1, 2, 3]);
      },
    });
    await new Promise((res) => setTimeout(res, 0));
    expect(reads).toEqual(["notes/img/a.png"]);
    const imgs = r.root.querySelectorAll("img");
    expect(imgs.length).toBe(1);
    expect(imgs[0]?.getAttribute("src")).toBe("blob:x");
    expect(r.root.textContent).toContain("[image: remote]");
    expect(r.root.textContent).toContain("[image: data]");
    r.dispose();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:x");
  });

  it("shows math, diagrams and charts as source with a note", () => {
    const root = render("```mermaid\ngraph TD\n```\n\n```vega-lite\n{}\n```\n\n```math\nx^2\n```\n\n$$\ny = 1\n$$\n");
    const notes = [...root.querySelectorAll(".preview-note")].map((n) => n.textContent);
    expect(notes).toEqual([
      "This version does not draw diagrams; the source is shown.",
      "This version does not draw charts; the source is shown.",
      "This version does not draw math; the source is shown.",
      "This version does not draw math; the source is shown.",
    ]);
    expect(root.querySelector("svg, canvas")).toBeNull();
    expect(root.textContent).toContain("graph TD");
  });

  it("draws GitHub Flavored Markdown and alerts", () => {
    const root = render("# Title\n\n| a | b |\n|:-:|--:|\n| 1 | 2 |\n\n- [x] done\n- [ ] todo\n\n~~old~~\n\n> [!WARNING]\n> Careful\n");
    expect(root.querySelector("h1")?.id).toBe("doc-title");
    expect(root.querySelector("th")?.className).toBe("align-center");
    expect(root.querySelectorAll("input[type=checkbox]").length).toBe(2);
    expect(root.querySelector("del")?.textContent).toBe("old");
    const alert = root.querySelector(".preview-alert-warning");
    expect(alert?.textContent).toBe("WarningCareful");
  });

  it("decodes character references in text, not in code", () => {
    const root = render("A &amp; B &lt;x&gt; `&amp;`");
    expect(root.querySelector("p")?.textContent).toBe("A & B <x> &amp;");
  });
});

describe("preview helpers", () => {
  it("resolves folder paths", () => {
    expect(folderPath("a/b/Doc.md", "../c.md")).toBe("a/c.md");
    expect(folderPath("a/Doc.md", "/top.md#x")).toBe("top.md");
    expect(folderPath("Doc.md", "My%20Notes.md")).toBe("My Notes.md");
    expect(folderPath("Doc.md", "../../x.md")).toBeNull();
    expect(folderPath("Doc.md", "https://x")).toBeNull();
    expect(folderPath("Doc.md", "//host/x")).toBeNull();
  });
  it("knows web links", () => {
    expect(isWebLink("https://x")).toBe(true);
    expect(isWebLink("mailto:a@b.c")).toBe(true);
    expect(isWebLink("javascript:x")).toBe(false);
  });
  it("decodes entities", () => {
    expect(decodeEntities("&amp;&#65;&#x42;&bogus;")).toBe("&AB&bogus;");
  });
});

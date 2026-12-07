// SPDX-License-Identifier: MIT
/**
 * The rendered preview. Every document is untrusted, so the preview is
 * built node by node from the Markdown lexer's tokens, and no string is
 * ever parsed as HTML:
 *
 * - raw HTML is shown as text, inert; HTML comments are left out, as a
 *   browser would leave them out;
 * - a web link opens in a new tab with no opener and no referrer; a link to
 *   a Markdown document in the folder opens it in the app; any other link is
 *   shown as text;
 * - an image is shown only when it is a file in the folder of a known image
 *   type, read through the app's storage;
 * - math, diagram, chart and wireframe sources are shown as source, with a
 *   note that this version does not draw them.
 *
 * Markers are removed before rendering (core's `markers.strip`).
 */
import { links, markers, threads } from "@aquamark/core";
import { Lexer, type Token, type Tokens } from "marked";
import { imageType } from "../shared/policy.js";
import { h, type Child } from "./dom.js";

export interface PreviewContext {
  /** The document's path in the folder. */
  path: string;
  /** Read an image's bytes from the folder, or null. */
  readImage(path: string): Promise<Uint8Array | null>;
  /** Open a Markdown document of the folder. */
  openDocument(path: string): void;
}

/** What a preview made: the nodes, and a way to free the image URLs they hold. */
export interface Rendered {
  root: HTMLElement;
  dispose(): void;
}

const NOT_DRAWN: Record<string, string> = {
  math: "math",
  mermaid: "diagram",
  "vega-lite": "chart",
  wirelith: "wireframe",
};

const ALERT = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i;

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/** Decode the character references the lexer leaves in text. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]+);/gi, (whole, ref: string) => {
    if (ref[0] === "#") {
      const code = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED[ref.toLowerCase()] ?? whole;
  });
}

/** The folder part of a tree path. */
function dirOf(p: string): string {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
}

/** A link's destination as a tree path, or null when it leaves the folder or is not a path. */
export function folderPath(from: string, href: string): string | null {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("//")) return null;
  let target = href.split("#")[0] ?? "";
  if (target === "") return null;
  try {
    target = decodeURIComponent(target);
  } catch {
    return null;
  }
  const joined = target.startsWith("/") ? target.slice(1) : dirOf(from) === "" ? target : `${dirOf(from)}/${target}`;
  try {
    return threads.normalizePath(joined);
  } catch {
    return null;
  }
}

/** True for a web or mail address the preview may link to. */
export function isWebLink(href: string): boolean {
  return /^(https?:|mailto:)/i.test(href);
}

export function renderPreview(text: string, ctx: PreviewContext): Rendered {
  const urls: string[] = [];
  const slugs = new Map<string, number>();
  const root = h("div", { class: "preview-body" });
  const tokens = new Lexer({ gfm: true }).lex(markers.strip(text));

  function headingId(raw: string): string {
    const base = links.slugify(raw);
    const n = slugs.get(base) ?? 0;
    slugs.set(base, n + 1);
    return `doc-${n === 0 ? base : `${base}-${n}`}`;
  }

  function note(what: string): HTMLElement {
    return h("p", { class: "preview-note" }, `This version does not draw ${what}; the source is shown.`);
  }

  function image(t: Tokens.Image): Child {
    const alt = decodeEntities(t.text);
    const path = folderPath(ctx.path, t.href);
    const type = path ? imageType(path) : null;
    if (!path || !type) {
      return h("span", { class: "preview-missing", title: "Images are shown only from the folder" }, `[image: ${alt || "no description"}]`);
    }
    const img = h("img", { alt, title: t.title ?? undefined });
    void ctx
      .readImage(path)
      .then((bytes) => {
        if (!bytes) {
          img.replaceWith(h("span", { class: "preview-missing" }, `[image not found: ${alt || path}]`));
          return;
        }
        const url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type }));
        urls.push(url);
        img.src = url;
      })
      .catch(() => img.replaceWith(h("span", { class: "preview-missing" }, `[image could not be read: ${alt || path}]`)));
    return img;
  }

  function link(t: Tokens.Link): Child {
    const children = inline(t.tokens);
    const href = t.autolink ? t.href : decodeEntities(t.href);
    const title = t.title ? decodeEntities(t.title) : undefined;
    if (href.startsWith("#")) {
      const a = h("a", { href, title, class: "preview-anchor" }, ...children);
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const id = `doc-${href.slice(1)}`;
        const target = [...root.querySelectorAll("[id]")].find((el) => el.id === id || el.id.toLowerCase() === id.toLowerCase());
        target?.scrollIntoView({ block: "start" });
      });
      return a;
    }
    if (isWebLink(href)) {
      return h("a", { href, title, target: "_blank", rel: "noopener noreferrer", referrerpolicy: "no-referrer" }, ...children);
    }
    const path = folderPath(ctx.path, href);
    if (path && /\.md$/i.test(path)) {
      const a = h("a", { href: "#", title: title ?? path, class: "preview-doc-link", "data-path": path }, ...children);
      a.addEventListener("click", (e) => {
        e.preventDefault();
        ctx.openDocument(path);
      });
      return a;
    }
    return h("span", { class: "preview-plain-link", title: href.startsWith(links.HOST_LINK_PREFIX) ? "A link only a host can follow" : href }, ...children);
  }

  function inline(list: Token[] | undefined): Child[] {
    const out: Child[] = [];
    for (const t of list ?? []) {
      switch (t.type) {
        case "text":
          if (t.tokens && t.tokens.length > 0) out.push(...inline(t.tokens));
          else out.push(decodeEntities((t as Tokens.Text).text));
          break;
        case "escape":
          out.push(decodeEntities((t as Tokens.Escape).text));
          break;
        case "strong":
          out.push(h("strong", {}, ...inline(t.tokens)));
          break;
        case "em":
          out.push(h("em", {}, ...inline(t.tokens)));
          break;
        case "del":
          out.push(h("del", {}, ...inline(t.tokens)));
          break;
        case "codespan":
          out.push(h("code", {}, (t as Tokens.Codespan).text));
          break;
        case "br":
          out.push(h("br"));
          break;
        case "link":
          out.push(link(t as Tokens.Link));
          break;
        case "image":
          out.push(image(t as Tokens.Image));
          break;
        case "checkbox":
          out.push(h("input", { type: "checkbox", disabled: true, checked: (t as Tokens.Checkbox).checked, "aria-label": "task" }), " ");
          break;
        case "html": {
          const raw = (t as Tokens.HTML).text;
          if (!/^<!--[\s\S]*-->$/.test(raw.trim())) out.push(h("code", { class: "preview-raw-html", title: "Raw HTML, shown as text" }, raw));
          break;
        }
        default:
          out.push((t as { raw?: string }).raw ?? "");
      }
    }
    return out;
  }

  function block(list: Token[]): Child[] {
    const out: Child[] = [];
    for (const t of list) {
      switch (t.type) {
        case "space":
        case "def":
          break;
        case "heading": {
          const ht = t as Tokens.Heading;
          const level = Math.min(Math.max(ht.depth, 1), 6);
          out.push(h(`h${level}` as "h1", { id: headingId(decodeEntities(ht.text)) }, ...inline(ht.tokens)));
          break;
        }
        case "paragraph": {
          const pt = t as Tokens.Paragraph;
          if (/^\s*\$\$/.test(pt.text)) {
            out.push(h("figure", { class: "preview-source" }, note("math"), h("pre", {}, h("code", {}, pt.text))));
          } else {
            out.push(h("p", {}, ...inline(pt.tokens)));
          }
          break;
        }
        case "code": {
          const ct = t as Tokens.Code;
          const lang = (ct.lang ?? "").trim().split(/\s+/)[0] ?? "";
          const what = NOT_DRAWN[lang];
          const pre = h("pre", {}, h("code", { "data-lang": lang || undefined }, ct.text));
          if (what) out.push(h("figure", { class: "preview-source" }, note(`${what}s`.replace("maths", "math")), pre));
          else if (lang === "mica-recipe") out.push(h("figure", { class: "preview-recipe" }, h("figcaption", {}, "Recipe (see the Recipes panel)"), pre));
          else out.push(pre);
          break;
        }
        case "blockquote": {
          const bt = t as Tokens.Blockquote;
          const m = ALERT.exec(bt.text);
          if (m) {
            const kind = (m[1] as string).toLowerCase();
            out.push(h("div", { class: `preview-alert preview-alert-${kind}`, role: "note" }, h("p", { class: "preview-alert-title" }, kind[0]!.toUpperCase() + kind.slice(1)), ...block(dropAlertLine(bt.tokens))));
          } else {
            out.push(h("blockquote", {}, ...block(bt.tokens)));
          }
          break;
        }
        case "list": {
          const lt = t as Tokens.List;
          const items = lt.items.map((item) => h("li", { class: item.task ? "task" : undefined }, ...(item.loose ? block(item.tokens) : inlineOrBlock(item.tokens))));
          out.push(lt.ordered ? h("ol", { start: lt.start === "" || lt.start === 1 ? undefined : lt.start }, ...items) : h("ul", {}, ...items));
          break;
        }
        case "table": {
          const tt = t as Tokens.Table;
          const cell = (c: Tokens.TableCell, tag: "th" | "td"): HTMLElement => h(tag, { class: c.align ? `align-${c.align}` : undefined }, ...inline(c.tokens));
          out.push(
            h(
              "div",
              { class: "preview-table" },
              h("table", {}, h("thead", {}, h("tr", {}, ...tt.header.map((c) => cell(c, "th")))), h("tbody", {}, ...tt.rows.map((r) => h("tr", {}, ...r.map((c) => cell(c, "td")))))),
            ),
          );
          break;
        }
        case "hr":
          out.push(h("hr"));
          break;
        case "html": {
          const raw = (t as Tokens.HTML).text;
          if (!/^<!--[\s\S]*-->\s*$/.test(raw.trim())) {
            out.push(h("figure", { class: "preview-raw-html" }, h("p", { class: "preview-note" }, "Raw HTML, shown as text."), h("pre", {}, h("code", {}, raw))));
          }
          break;
        }
        case "text":
          out.push(h("p", {}, ...inline((t as Tokens.Text).tokens ?? [t])));
          break;
        default:
          out.push(h("p", {}, (t as { raw?: string }).raw ?? ""));
      }
    }
    return out;
  }

  /** A tight list item's tokens: text runs inline, anything else as blocks. */
  function inlineOrBlock(list: Token[]): Child[] {
    const out: Child[] = [];
    for (const t of list) {
      if (t.type === "text") out.push(...inline(t.tokens && t.tokens.length > 0 ? t.tokens : [t]));
      else if (t.type === "checkbox") out.push(...inline([t]));
      else out.push(...block([t]));
    }
    return out;
  }

  root.append(...(block(tokens).filter((c): c is Node | string => Boolean(c)) as (Node | string)[]));
  return {
    root,
    dispose() {
      for (const u of urls.splice(0)) URL.revokeObjectURL(u);
    },
  };
}

/** The tokens of an alert block quote without its `[!TYPE]` line. */
function dropAlertLine(tokens: Token[]): Token[] {
  const [first, ...rest] = tokens;
  if (!first || first.type !== "paragraph") return tokens;
  const p = first as Tokens.Paragraph;
  const [lead, ...others] = p.tokens;
  if (!lead || lead.type !== "text") return tokens;
  const text = (lead as Tokens.Text).text.replace(ALERT, "");
  const trimmed: Token[] = text === "" ? others : [{ ...(lead as Tokens.Text), text, raw: text, tokens: undefined }, ...others];
  return trimmed.length === 0 ? rest : [{ ...p, tokens: trimmed }, ...rest];
}

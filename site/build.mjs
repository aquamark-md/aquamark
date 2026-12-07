// SPDX-License-Identifier: MIT
/**
 * Builds the AquaMark website as static files, to be served from the root
 * of a domain:
 *
 *   index.html        what AquaMark is, with links to the spec, the source and the app
 *   spec/index.html   the specification, rendered from spec/spec.md
 *   app/              the hosted review app, copied from packages/desk/dist/hosted
 *   style.css
 *
 * The pages load nothing but their own style sheet: no script, no font, no
 * image from anywhere, no tracking. Raw HTML in the specification is shown as
 * text. Build the review app first (`pnpm build` at the root does both).
 *
 *   node site/build.mjs [--out <folder>]   default: site/dist
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { links } from "@aquamark/core";
import { Marked } from "marked";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ROOT = path.resolve(HERE, "..");
export const REPO_URL = "https://github.com/aquamark-md/aquamark";

/** The policy every page carries: its own style sheet, and nothing else. */
export const PAGE_POLICY = "default-src 'none'; style-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; object-src 'none'";

function esc(s) {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** One page. `up` is the way back to the site's root from the page, such as "" or "../". */
function page({ title, description, up, current, body }) {
  const nav = [
    ["", "Home"],
    ["spec/", "Specification"],
    ["app/", "Review app"],
  ]
    .map(([href, label]) => `<a href="${up}${href}"${current === href ? ' aria-current="page"' : ""}>${label}</a>`)
    .join("\n        ");
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta http-equiv="Content-Security-Policy" content="${PAGE_POLICY}" />
    <meta name="referrer" content="no-referrer" />
    <meta name="color-scheme" content="light dark" />
    <meta name="description" content="${esc(description)}" />
    <title>${esc(title)}</title>
    <link rel="stylesheet" href="${up}style.css" />
  </head>
  <body>
    <a class="skip" href="#main">Skip to the content</a>
    <header class="site-header">
      <a class="brand" href="${up}">AquaMark</a>
      <nav aria-label="Site">
        ${nav}
        <a href="${REPO_URL}">Source</a>
      </nav>
    </header>
${body}
    <footer class="site-footer">
      <p>AquaMark is open source under the MIT licence. This site sets no cookies and asks no other site for anything.</p>
    </footer>
  </body>
</html>
`;
}

function landing() {
  const body = `    <main id="main" class="landing">
      <h1>AquaMark</h1>
      <p class="lede">An open format for review and automation in plain Markdown. People and software agents comment on a document, suggest changes, resolve threads and declare scheduled updates, using only files: no server and no database.</p>
      <p class="status">Version 0.1, unstable: the syntax may change in any 0.x minor version.</p>
      <ul class="actions">
        <li><a class="button primary" href="spec/">Read the specification</a></li>
        <li><a class="button" href="app/">Open the review app</a></li>
        <li><a class="button" href="${REPO_URL}">Get the source and the tools</a></li>
      </ul>

      <h2>The format in one screen</h2>
      <p>A comment is an invisible pair of HTML comments around the text it is about. Its thread lives in an append-only JSON Lines file beside the document.</p>
      <pre><code>${esc("The launch moves to <!--mica:c:q7Lw2RtY9pXa-->the second week of May<!--/mica:c:q7Lw2RtY9pXa-->.")}</code></pre>
      <pre><code>notes/Launch.md
notes/.mica/k3J9qzPl2Xa1/manifest.json
notes/.mica/k3J9qzPl2Xa1/comments/comments.jsonl</code></pre>
      <pre><code>${esc('{"id":"Hc81KxwQ0pZr","thread":"q7Lw2RtY9pXa","kind":"comment","ts":"2026-05-02T09:14:00Z","actor":{"name":"Ines Okafor"},"body":"Does this still hold?"}')}</code></pre>
      <p>A suggestion is the same idea with <code>s-</code> and <code>s+</code> pairs, and accepting it is a pure text operation. A <code>mica-recipe</code> block declares a scheduled update that runs only once a person approves its exact text. A Markdown renderer that knows nothing of AquaMark shows the document's text and nothing else.</p>

      <h2>The review app</h2>
      <p>The <a href="app/">review app</a> opens a folder of documents in your browser, so you can comment, suggest, resolve and check links. Your files stay on your computer: nothing is uploaded. If your browser cannot open a folder, try the sample there, or run the app locally:</p>
      <pre><code>npx --yes @aquamark/desk</code></pre>
    </main>`;
  return page({
    title: "AquaMark: review and automation in plain Markdown",
    description: "An open format for comments, suggestions and scheduled updates in plain Markdown files.",
    up: "",
    current: "",
    body,
  });
}

/** The specification as HTML, with an id on every heading (spec 10.3) and a table of contents. */
export function renderSpec(markdown) {
  const seen = new Map();
  const toc = [];
  const marked = new Marked({ gfm: true });
  marked.use({
    renderer: {
      // Raw HTML in the source is shown as text, never passed through.
      html(token) {
        return token.block ? `<pre class="raw">${esc(token.text)}</pre>\n` : esc(token.text);
      },
      heading(token) {
        const base = links.slugify(token.text);
        const n = seen.get(base) ?? 0;
        seen.set(base, n + 1);
        const id = n === 0 ? base : `${base}-${n}`;
        const inner = this.parser.parseInline(token.tokens);
        if (token.depth === 2 || token.depth === 3) toc.push({ depth: token.depth, id, text: token.text });
        return `<h${token.depth} id="${esc(id)}">${inner}</h${token.depth}>\n`;
      },
      link(token) {
        const inner = this.parser.parseInline(token.tokens);
        let href = token.href;
        // A link to a file of the repository goes to it on the source host.
        if (!/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith("#")) href = `${REPO_URL}/blob/main/spec/${href}`;
        if (!/^(https?:|mailto:|#)/i.test(href)) return inner;
        return `<a href="${esc(href)}">${inner}</a>`;
      },
      image(token) {
        return esc(token.text);
      },
    },
  });
  const html = marked.parse(markdown);
  return { html, toc };
}

function specPage(markdown) {
  const { html, toc } = renderSpec(markdown);
  const list = toc.map((t) => `<li class="toc-${t.depth}"><a href="#${esc(t.id)}">${esc(t.text)}</a></li>`).join("\n          ");
  const body = `    <div class="spec-layout">
      <nav class="toc" aria-label="Contents">
        <h2>Contents</h2>
        <ol>
          ${list}
        </ol>
      </nav>
      <main id="main" class="spec">
${html}
      </main>
    </div>`;
  return page({
    title: "AquaMark 0.1 specification",
    description: "The AquaMark 0.1 specification: markers, sidecars, threads, recipes and links in plain Markdown files.",
    up: "../",
    current: "spec/",
    body,
  });
}

async function copyTree(from, to) {
  await fs.mkdir(to, { recursive: true });
  for (const entry of await fs.readdir(from, { withFileTypes: true })) {
    const a = path.join(from, entry.name);
    const b = path.join(to, entry.name);
    if (entry.isDirectory()) await copyTree(a, b);
    else if (entry.isFile()) await fs.copyFile(a, b);
  }
}

export async function build(out = path.join(HERE, "dist"), hosted = path.join(ROOT, "packages", "desk", "dist", "hosted")) {
  try {
    await fs.access(path.join(hosted, "index.html"));
  } catch {
    throw new Error("the hosted review app is not built: run the desk package's build first");
  }
  await fs.rm(out, { recursive: true, force: true });
  await fs.mkdir(path.join(out, "spec"), { recursive: true });
  await fs.writeFile(path.join(out, "index.html"), landing());
  await fs.writeFile(path.join(out, "spec", "index.html"), specPage(await fs.readFile(path.join(ROOT, "spec", "spec.md"), "utf8")));
  await fs.copyFile(path.join(HERE, "style.css"), path.join(out, "style.css"));
  await copyTree(hosted, path.join(out, "app"));
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--out");
  const out = i > 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : undefined;
  build(out).then(
    (dir) => process.stdout.write(`site: built ${path.relative(process.cwd(), dir) || "."}\n`),
    (err) => {
      process.stderr.write(`site: ${err instanceof Error ? err.message : "build failed"}\n`);
      process.exitCode = 1;
    },
  );
}

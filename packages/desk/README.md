# @aquamark/desk

A small web app for reviewing a folder of [AquaMark 0.1](../../spec/spec.md)
documents: read them, comment, suggest changes, decide on suggestions,
resolve threads, check the folder and look at its recipes. Everything it
writes is plain files in the folder, in the format the specification
defines, so the command, the MCP server and any other AquaMark tool see the
same review.

Status: 0.x, unstable.

**What it is not.** It is not a general editor or a notes app, and it edits
Markdown source, not rich text. It has no accounts, does no sharing, syncs
nothing and stores nothing in the cloud. It has no live co-editing. It never
runs a recipe. It does not draw math, diagrams or charts; it shows their
source.

## Start it

You need Node 22 or newer.

```sh
npx --yes @aquamark/desk [folder] [--port <n>] [--no-open]
```

- `folder`: the folder to review. Default: the current folder.
- `--port <n>`: listen on this port (1024 to 65535). Default: a free port.
- `--no-open`: print the address but do not open a browser.

The command starts a server on 127.0.0.1, prints an address and opens it in
your browser. The address works once: it carries a secret that the browser
exchanges for a session cookie. Press Ctrl+C to stop.

There is also a hosted version of the app, which runs entirely in the
browser; see [The hosted app](#the-hosted-app).

## What you can do

- **Read and edit.** The folder's Markdown documents are listed on the left,
  without folders whose names start with a dot. The editor shows the source
  with review markers and their guard characters hidden and the marked text
  highlighted. A preview can be shown beside it or hidden.
- **Comment and suggest.** Select text and choose Comment (Ctrl+Alt+M), or
  Suggest to propose replacing, deleting or inserting text.
- **Threads.** Each thread shows where it is, its comments with the names
  written in the file, its decision, and who holds a claim on it and until
  when. Reply, resolve and reopen; accept or reject a suggestion. A thread
  whose place in the text is gone is still listed. Lines of kinds the app
  does not know stay in the file untouched.
- **Problems.** What the command's `check` reports for the open document or
  the whole folder, including review marks that need a guard character.
- **Recipes.** A document's recipe block, its schedule in words and what a
  run may do. In the local app you can approve it, and see when it is next
  due and how its last run ended, from the same records the command keeps.
- **Your name.** The app asks for it before your first write and remembers
  it. Names are shown exactly as written: anyone can write any name into a
  file, so the app does not treat them as verified.

The app works with the keyboard: every control is a labelled button, link
or field with a visible focus, the side panels are tabs you move between
with the arrow keys, and Ctrl+S saves. It follows the system's light or dark
setting, or the one you choose.

## Saving, and changes made by others

Before every write the app reads the file again (spec 8.5). If another
program changed it since you opened it, nothing is written: the app says so
and lets you reload the file, or keep your text as a copy beside it, without
its review markers. The open document and its comments are checked for
changes every two seconds while the page is visible, and reloaded when you
have no unsaved changes.

When a sync tool has left conflict copies of a comments file (spec 8.3),
the app shows their lines and offers to merge them into the file; nothing
in the copies is changed.

## What it touches on disk

Inside the folder, it writes only:

- Markdown documents (`.md`), outside folders whose names start with a dot;
- files inside `.mica` sidecar folders: each document's manifest and its
  comments file.

It moves, renames and deletes nothing, and it never writes through a
symbolic link. A copy of your text, when you ask for one, is a new document
beside the original.

Outside the folder, the local app uses only the command's configuration
directory (`AQUAMARK_CONFIG_DIR`, or the platform's usual place for it):
it keeps your name in `desk.json` there, writes recipe approvals to the same
`approvals.jsonl` the command uses, and reads the command's run records. The
hosted app writes nothing outside the folder you open except, in the
browser's own storage for the site, your name and your copy of the sample.

## Security, in plain words

Every document is treated as untrusted, whoever wrote it.

**The local server**

- It listens only on 127.0.0.1, so other machines cannot reach it.
- The address it prints holds a long random secret that works once. Your
  browser exchanges it for a session cookie that scripts cannot read and
  other sites cannot send. Every request needs that cookie.
- It refuses requests addressed to any other host name, changes coming from
  any other web page, and requests from other sites. It sends no headers
  that would let another site read its answers.
- Every page it sends forbids scripts and styles from anywhere but itself,
  inline scripts and being shown inside another page. A file from the folder
  is only ever sent to the app as bytes, never as a page of its own.
- It resolves every path to the real file, following symbolic links, and
  refuses one that leads outside the folder. It checks a file's size before
  reading it.
- It opens your browser by starting the platform's own opener directly,
  without a shell.
- The secret appears in the opener's command line while it starts, where
  other programs of the same user could see it. It works only once.

**The preview**

- It is built from the Markdown's structure, never by handing text to the
  browser as HTML. Raw HTML in a document is shown as text.
- Web links open in a new tab that cannot reach back to the app. Links to
  other documents in the folder open them in the app.
- Images are shown only from the folder. Math, diagrams and charts are
  shown as their source, with a note.

**The hosted app**

- It is static files. The browser opens your folder directly; nothing is
  uploaded, and the page asks no other site for anything: no fonts, no
  analytics, no service worker.
- Its page carries a content security policy that allows only its own
  files, no inline script and no HTML built from strings.

## The hosted app

`pnpm build` also writes a static build of the same app to `dist/hosted`, for
a website. It is not part of the published package. Its first screen offers
**Open a folder**, which asks the browser to open a folder on your computer,
and **Try the sample**, which copies a small sample folder into the
browser's own storage; your copy of it stays there. Recipes are shown
read-only: an approval has to be kept outside the folder, where a recipe
runner on your computer can trust it, and a browser has nowhere outside the
folder to keep one. Approve recipes with the local app or the command.

**Which browsers can open a folder.** Opening a folder needs the browser's
File System Access interface, which desktop Chrome and Edge provide (from
version 86) and Firefox and Safari do not. The sample needs files a page can
write in the browser's own storage, which Chrome and Edge 86, Firefox 111
and Safari 26 or newer provide. Where neither works, the first screen says
so and shows the command for the local app.

## Development

```sh
pnpm install
pnpm build                                 # the server, the local app and the hosted app
pnpm --dir packages/desk run test:e2e      # browser tests; build first
```

The browser tests drive a headless browser through the `playwright-core`
package, which needs its browser installed once; the `desk-browser` job in
[the CI workflow](../../.github/workflows/ci.yml) shows the command.

The sample folder is [`sample/`](sample): four short documents about an
invented project, with an open thread, a resolved thread, a suggested
replacement waiting for a decision, a recipe and one broken link. It is made
by `node scripts/make-sample.mjs`, through `@aquamark/core`'s own review
functions; a test fails when it drifts from what the script makes.

The published package has no runtime dependencies other than `@aquamark`
packages: the browser code is bundled.

## License

MIT. Third-party licences are in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

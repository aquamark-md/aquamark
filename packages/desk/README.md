# @aquamark/desk

A small web app for reviewing a folder of [AquaMark 0.1](../../spec/spec.md)
documents. It is not a general editor or a notes app.

Status: in development, unstable.

## Start it

```sh
npx --yes @aquamark/desk [folder] [--port <n>] [--no-open]
```

The command starts a server on 127.0.0.1, prints an address and opens it in
your browser. The address works once: it carries a secret that the browser
exchanges for a session cookie. Press Ctrl+C to stop.

## What is here so far

- One storage interface for every way the app reaches files: list a folder,
  read a file with a version stamp, write a file only if its version is
  unchanged, append with read-back, and stat. Backends: a folder opened in
  the browser through the File System Access interface, the browser's
  origin-private file system, and HTTP to the local server.
- The folder's Markdown documents as a tree, without folders whose names
  start with a dot.
- The source editor, with markers and guards hidden and anchored text shown,
  and a preview that can be shown beside it or hidden.
- Saving under spec section 8.5: the file is read again just before it is
  written, and when another program changed it, nothing is written; the app
  says so and offers to reload it or to keep your text as a copy.

## Reviewing

- **Threads.** Select text and choose Comment, or Suggest to propose
  replacing, deleting or inserting text. Each thread shows where it is,
  its comments with the names written in the file, and who holds a claim
  on it and until when. Reply, resolve and reopen; accept or reject a
  suggestion. A thread whose place in the text is gone is still listed.
  Lines of kinds the app does not know stay in the file untouched.
- **Your name.** The app asks for it before your first write and remembers
  it. Names are shown as written: anyone can write any name into a file.
- **Conflict copies.** When a sync tool left copies of a comments file, the
  app shows their lines and offers to merge them into the file.
- **Problems.** What the command's `check` reports for the open document,
  or for the whole folder, including review marks that need a guard.
- **Recipes.** Each document's recipe block, its schedule in words and what
  a run may do. In the local app you can approve it, and see when it is
  next due and how its last run ended, from the same records the command
  keeps. The app never runs a recipe.

Every write goes through `@aquamark/core`, reads the document again first,
and writes nothing if another program changed it (spec 8.5).

## What it writes

Only Markdown documents (`.md`) outside folders whose names start with a dot,
and files inside `.mica` sidecar folders. It moves, renames and deletes
nothing.

## The local server

- Listens on 127.0.0.1 only, on a free port unless you give one.
- Every request needs the session cookie (HttpOnly, SameSite=Strict). The
  secret in the printed address works once.
- Refuses a request whose Host is not its own address and port, and a
  change whose Origin is not its own. Sends no cross-origin headers.
- Sends a content security policy that allows only its own origin, no
  inline script and no framing, and `nosniff` on every response. A file from
  the folder is only ever sent to the app as bytes, never as a page.
- Resolves every path to its real path, symbolic links included, and
  refuses one that leaves the folder. Never writes through a link.
- Keeps your name in the command's configuration directory, and reads the
  command's approval and run records there. Touches nothing else outside
  the folder.
- Opens the browser by starting the platform's opener directly, with no
  shell.

## The hosted build

`pnpm build` also writes a static build of the same app to `dist/hosted`,
for a website. It is not part of the published package. Its first screen
offers two things: **Open a folder**, which asks the browser to open a folder
on your computer, and **Try the sample**, which copies a small sample folder
into the browser's own storage. Nothing is uploaded, the page asks no other
origin for anything, and it registers no service worker. Its content security
policy is in the page itself, with trusted types enforced. Recipes are shown
read-only there.

The sample folder is [`sample/`](sample): four short documents about an
invented project, with an open thread, a resolved thread, a suggested
replacement waiting for a decision, a recipe and one broken link. It is made
by `node scripts/make-sample.mjs`, through `@aquamark/core`'s own review
functions.

## The preview

Every document is treated as untrusted. The preview is built from the
Markdown's tokens, never by parsing a string as HTML: raw HTML is shown as
text, web links open in a new tab with no opener, images are shown only from
the folder, and math, diagrams and charts are shown as their source.

## License

MIT. Third-party licences are in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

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

## The preview

Every document is treated as untrusted. The preview is built from the
Markdown's tokens, never by parsing a string as HTML: raw HTML is shown as
text, web links open in a new tab with no opener, images are shown only from
the folder, and math, diagrams and charts are shown as their source.

## License

MIT. Third-party licences are in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

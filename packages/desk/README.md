# @aquamark/desk

A small web app for reviewing a folder of [AquaMark 0.1](../../spec/spec.md)
documents. It is not a general editor or a notes app.

Status: in development, unstable. The command that starts it on your own
machine is not part of this version yet.

## What is here so far

- One storage interface for every way the app reaches files: list a folder,
  read a file with a version stamp, write a file only if its version is
  unchanged, append with read-back, and stat. Backends: a folder opened in
  the browser through the File System Access interface, and the browser's
  origin-private file system.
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

## The preview

Every document is treated as untrusted. The preview is built from the
Markdown's tokens, never by parsing a string as HTML: raw HTML is shown as
text, web links open in a new tab with no opener, images are shown only from
the folder, and math, diagrams and charts are shown as their source.

## License

MIT. Third-party licences are in
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

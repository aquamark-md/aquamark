# @aquamark/desk

## 0.1.1

### Patch Changes

- d1565d6: `aquamark-desk` now says plainly why it could not start: there is no folder at the path given, the path is a file rather than a folder, the folder cannot be read, or the port given with `--port` is already in use (with how to choose another). It used to print only an error code, such as `could not start (ENOENT)`.

## 0.1.0

### Minor Changes

- 09e76d6: The hosted build can now try a sample folder: "Try the sample" copies four short documents about an invented project, with open and resolved threads, a suggestion waiting for a decision, a recipe and a broken link, into the browser's own storage, and keeps the person's copy there. When the browser cannot open a folder, the first screen says so, keeps the sample where it can, and shows the command for the local app.
- 9671a73: Add the review features to the app: comment on a selection, reply, resolve and reopen; suggest a replacement, deletion or insertion, and accept or reject it; see who holds a claim on a thread and until when; merge conflict copies of a comments file when offered. A Problems panel shows what the command's `check` reports, and a Recipe panel shows each recipe's schedule in words; the local app can approve a recipe with the command's own records. Every write goes through `@aquamark/core` and is refused, writing nothing, when the document changed on disk.
- 78e6193: Add the `aquamark-desk` command, which starts the review app on this machine for one folder: a server on 127.0.0.1 only, reached through a printed address whose single-use secret is exchanged for a session cookie. It refuses requests for any other Host, changes from any other Origin, and every path that leaves the folder, symbolic links included; it writes only Markdown documents and sidecar files, deletes nothing, and keeps the person's name, and reads the command's approval and run records, in the command's configuration directory.
- 410e2b5: Add @aquamark/desk, a small web app for reviewing a folder of Markdown documents. This first part has the storage interface the app is built on, with backends for a folder opened in the browser and for the browser's origin-private file system, and the app shell: the folder's documents, the source editor with markers hidden, a preview that treats every document as untrusted, and saving that refuses to overwrite a file another program changed.

### Patch Changes

- e37adb0: The hosted app offers the sample only where the browser can write files in its own storage, and the package's README now covers what the app is and is not, how to start it, what it touches on disk, its security model in plain words, and which browsers can open a folder.

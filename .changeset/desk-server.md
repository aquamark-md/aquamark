---
"@aquamark/desk": minor
---

Add the `aquamark-desk` command, which starts the review app on this machine for one folder: a server on 127.0.0.1 only, reached through a printed address whose single-use secret is exchanged for a session cookie. It refuses requests for any other Host, changes from any other Origin, and every path that leaves the folder, symbolic links included; it writes only Markdown documents and sidecar files, deletes nothing, and keeps the person's name, and reads the command's approval and run records, in the command's configuration directory.

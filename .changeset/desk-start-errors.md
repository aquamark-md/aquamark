---
"@aquamark/desk": patch
---

`aquamark-desk` now says plainly why it could not start: there is no folder at the path given, the path is a file rather than a folder, the folder cannot be read, or the port given with `--port` is already in use (with how to choose another). It used to print only an error code, such as `could not start (ENOENT)`.

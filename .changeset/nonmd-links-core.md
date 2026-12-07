---
"@aquamark/core": patch
---

Resolve a relative link to any file under the root, whatever its name ends in (spec 10.2): an `.mdx` file, an image or a file with no extension is no longer broken. Its fragment is checked only when the target is a Markdown document, a name ending in `.md`; on any other file it is returned percent-decoded and unchecked (spec 10.3). Wiki links still name Markdown documents only. `Tree` gains an optional `files` list of the files that are not Markdown documents, and `treeFromStore` fills it by name, never reading those files.

---
"@aquamark/cli": patch
---

`check` no longer reports a link to an `.mdx` file, an image, a file with no extension or any other existing file as `broken_link`, and does not check a fragment on such a link. It lists those files by name and never reads one to resolve a link.

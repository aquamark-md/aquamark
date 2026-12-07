---
"@aquamark/cli": patch
---

Refuse with `unsupported_document` to write markers into a file whose name ends in `.mdx`, in any case: `comments add`, `suggest add`, `repair`, and `convert --from criticmarkup` into such a file. Listing, replies, accept, reject and conversion to CriticMarkup still work. `check` now walks `.mdx` files too and reports each marker found in one as the problem `unsupported_document`, checking nothing else in that file.

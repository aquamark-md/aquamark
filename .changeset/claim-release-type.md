---
"@aquamark/core": patch
---

Add the `release` line kind (experimental, spec 8.4) to the shared types: `ReleaseLine`, with `of` naming the claim it ends. Folding collects release lines in a new `releases` list on each thread, and line validation requires `of`.

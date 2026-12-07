---
"@aquamark/cli": minor
---

Merge conflict copies of `comments.jsonl` (spec 8.3). A sync tool may leave copies such as `comments (copy 2).jsonl` beside it. `comments list` and `convert --to criticmarkup` now show the threads of the merge, writing nothing. Every command that writes to the sidecar first appends to `comments.jsonl`, byte for byte and in merge order, each line of a copy whose `id` it does not hold, then its own lines. Existing lines never move, copies are left in place, and lines without an `id` or a valid `ts` are not carried over.

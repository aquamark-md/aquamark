---
"@aquamark/mcp": patch
---

New tools `comment_claim` and `comment_release`, matching `comments claim` and `comments release`. They need a `via`, which defaults to the client's name as on every write; without one they refuse with `via_required`. `comments_list` reports each comment's holder and when its claim ends.

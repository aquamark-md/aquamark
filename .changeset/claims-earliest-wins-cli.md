---
"@aquamark/cli": patch
---

New `comments claim <doc> --comment <id> [--ttl <seconds>]` appends an agent's claim, reads the file back and prints the claim id with `holder` or `not_holder`; `comments release <doc> --claim <id>` ends a claim, for its own actor only. Both need `--via`. `comments list --json` gives each comment its `holder` and `until`, and a claim's `active` now means it is live. A reply with `--via` goes through only when the replier holds the comment or no claim is live. The operations are exported as `claimComment` and `releaseClaim`.

---
"@aquamark/core": patch
---

Claims follow the new rule of spec 8.4 (experimental): the earliest live claim on a comment holds it. A claim is live from its `ts` until `ts` plus `ttl_s`, a release by its own actor, or its own actor's next comment in the thread, whichever comes first; a claim dated in the future is not live yet. New `claimHolder` returns the holder and when its claim ends, `claimEnd` and `isClaimLive` answer for one claim, and `CLAIM_TTL` gives the range and default. `activeClaim` now returns the holder (ties broken by id), and `mayAnswer` never holds back a person (an actor without `via`) and lets an agent answer only when it is the holder or no claim is live. Line validation refuses a `ttl_s` over 86400.

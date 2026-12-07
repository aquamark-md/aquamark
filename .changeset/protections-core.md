---
"@aquamark/core": patch
---

Keep markers out of other tools' syntax (spec 5, rules 9 and 10). A comment or suggestion is never written in front matter: a comment that starts there and reaches into the body starts at the body's start, and anything else there is refused with `inside_front_matter`. A marker is never written inside a tag: a comment grows to cover a tag it would cut, and a suggestion takes a whole tag as one token. A marker in front matter, or before a tag alone on its line after a blank line, needs no guard, so `unguardedMarkers` and `addMissingGuards` leave it alone.

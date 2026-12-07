---
"@aquamark/core": patch
---

Guards for markers at the start of a line (spec 4.6 and 5). Reading: a guard, `&#8288;` or the raw character U+2060, immediately before a marker is part of that marker, so `scan`, `strip`, `shape`, `accept`, `reject` and `remove` take it with the marker and it is never part of a segment's inner text; `markerHits` reports each guard's length. Writing: `addComment` and `addSuggestion` no longer move a comment's opening or closing marker to the end of the line before. Every marker stays where the selection starts and ends, and one that begins a line's content with text after it gets a guard. New: `placement.unguardedMarkers(doc)` lists the markers that need a guard and have none, and `placement.addMissingGuards(doc)` adds them and changes nothing else. The conformance adapter answers the new `write-comment`, `write-suggestion` and `guards` operations.

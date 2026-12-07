---
"@aquamark/core": patch
---

Placement now finds a table inside a block quote, nested quotes and a quote marker with no space after it included. Comment anchors and suggestions keep out of its pipes and delimiter row as they do for any other table, and a range that ends before a quoted table leaves out the blank quote lines above it.

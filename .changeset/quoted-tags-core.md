---
"@aquamark/core": patch
---

Read a tag spread over several lines inside a block quote as one tag (spec 5, rule 10). Each continuation line is read after its quote markers, in nested quotes and on lazy continuation lines too, so a quote marker's `>` no longer ends the tag early and no marker lands in the rest of it: a comment grows over the whole tag and a suggestion takes it whole. A line that opens a nested quote ends the tag's paragraph. A tag whose closing `>` is missing when its paragraph, heading or table cell ends is an unclosed tag, in a quote or not: a comment or suggestion with an end, or a point, from just after its `<` to the end of that block is refused with `inside_tag`.

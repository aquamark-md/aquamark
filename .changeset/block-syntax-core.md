---
"@aquamark/core": patch
---

Keep markers out of a line's opening syntax (spec 5, rule 11). A comment whose range starts on a heading's `#` run, a quote marker, a list marker, a task box or indentation now starts at the line's text; one that ends there ends at the end of the text on the line before; a point there moves to the start of the text. A heading's closing sequence, a setext underline, a thematic break and a fence line are never wrapped in part. A marker after quote or list markers keeps its guard; one after a heading's `#` run or a task box needs none. A suggestion whose old and new text open with the same syntax suggests only the text after it; one that changes the syntax itself is written as before.

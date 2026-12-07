---
"@aquamark/cli": patch
---

`check` reports a marker that begins a line's content without a guard as a warning, `unguarded_marker`, in a new `warnings` list; warnings never make `check` fail. New command `aquamark repair <doc> --actor <name>` adds every missing guard to a document, changes nothing else and reports the count (`repair` in the ops library). Comments, suggestions and conversion from CriticMarkup write a guard before a marker that opens a line, accepting and rejecting remove it with the marker, and a quote never cuts a guard.

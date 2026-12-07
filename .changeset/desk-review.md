---
"@aquamark/desk": minor
---

Add the review features to the app: comment on a selection, reply, resolve and reopen; suggest a replacement, deletion or insertion, and accept or reject it; see who holds a claim on a thread and until when; merge conflict copies of a comments file when offered. A Problems panel shows what the command's `check` reports, and a Recipe panel shows each recipe's schedule in words; the local app can approve a recipe with the command's own records. Every write goes through `@aquamark/core` and is refused, writing nothing, when the document changed on disk.

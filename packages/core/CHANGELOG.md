# @aquamark/core

## 0.2.0

### Minor Changes

- e1a1cc0: New helpers for hosts. `threads.followDocument` brings a sidecar along after a document was already renamed or moved: it finds the sidecar in the old folder by manifest name, or by token, repairs the manifest, or moves the sidecar to the new folder and refuses a key that is already there. `threads.conflictCopies`, `threads.readMergedThreads` and `threads.mergeConflictCopies` find conflict copies of `comments.jsonl`, read their merge (spec 8.3), and append a copy's missing lines byte for byte in merge order without rewriting the file. `threads.withDocument` reads one document from an editor's text. A new `review` module (`@aquamark/core/review`) holds the review actions the command line runs (add a comment, reply, resolve, reopen, suggest, accept and reject, with document and sidecar ordering and rollback) over a store and a `DocumentWriter`, and the helpers `findQuote`, `headingAt` and `clip`.

---
"@aquamark/mcp": patch
---

Build the server on version 2 of the protocol's SDK: `@modelcontextprotocol/server` 2.4.0 replaces `@modelcontextprotocol/sdk` 1.32.2. The tools, their schemas and their results are unchanged. A production install now adds 6 packages instead of 98, with no HTTP framework among them. Tool input schemas now declare JSON Schema 2020-12 instead of draft-07, and `tools/list` no longer lists the experimental `execution` field.

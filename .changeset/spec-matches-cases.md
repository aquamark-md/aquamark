---
"@aquamark/core": patch
"@aquamark/mcp": patch
---

Documentation only. The comment on `LinkRef.target` now says that a path target is percent-decoded there, and that `links.writtenPath(key)` gives the target as written, which is what spec 10.4 reports. The agent spec the MCP server serves as a resource now says that a close marker whose token is never opened is plain text, and that a `math` fence's content may hold markers.

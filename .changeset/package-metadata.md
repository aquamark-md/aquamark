---
"@aquamark/core": patch
"@aquamark/cli": patch
"@aquamark/mcp": patch
---

Prepare the packages for a public release: each package.json names the repository and asks for public access with provenance; the core package gains a readme; builds no longer emit source maps, so no published file points at a map that is not shipped; and the core package no longer ships its conformance adapters, which imported a file that was left out.

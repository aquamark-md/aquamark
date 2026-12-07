---
"@aquamark/mcp": minor
---

Add the `aquamark-mcp` server: a local MCP server over stdio for one tree root. It offers the command's operations as tools (`check`, `comments_list`, `comment_add`, `comment_reply`, `comment_resolve`, `comment_reopen`, `suggestion_add`, `suggestion_accept`, `suggestion_reject`, `recipes_list`, `recipe_status`, `convert`), the one-page agent spec as the resource `aquamark://spec/agent` and the `review` prompt. Every write needs an `actor`; `via` defaults to the client's name. Tool descriptions and results mark file content as untrusted data. There is no tool to approve a recipe.

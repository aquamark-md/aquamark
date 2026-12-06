# AquaMark

AquaMark is an open format, with reference tools, for review and automation in
plain Markdown. People and software agents use it to comment on a document,
suggest changes, resolve threads and declare scheduled updates, using only
files: no server and no database.

**Status: 0.1, unstable.** Syntax may change in any 0.x minor version.

Created by the team behind Mica.

## The format in one screen

A comment is an invisible pair of HTML comments around the text it is about.
Its thread lives in an append-only JSON Lines file beside the document.

```markdown
The launch moves to <!--mica:c:q7Lw2RtY9pXa-->the second week of May<!--/mica:c:q7Lw2RtY9pXa-->.
```

```text
notes/Launch.md
notes/.mica/k3J9qzPl2Xa1/manifest.json
notes/.mica/k3J9qzPl2Xa1/comments/comments.jsonl
```

```json
{"id":"Hc81KxwQ0pZr","thread":"q7Lw2RtY9pXa","kind":"comment","ts":"2026-05-02T09:14:00Z","actor":{"name":"Ines Okafor"},"body":"Does this still hold?"}
```

A suggestion is the same idea with `s-` and `s+` pairs; accepting it is a pure
text operation. A `mica-recipe` fence declares a scheduled update that runs
only once a person approves its exact text. Any renderer that knows nothing of
AquaMark shows the document's text and nothing else.

Read the full specification in [spec/spec.md](spec/spec.md).

## What is here

| Path | What it is |
|---|---|
| [spec/spec.md](spec/spec.md) | The specification, version 0.1 |
| [packages/core](packages/core) | `@aquamark/core`: the format as pure functions, with no runtime dependencies |
| [packages/cli](packages/cli) | `@aquamark/cli`: the `aquamark` command |
| [packages/mcp](packages/mcp) | `@aquamark/mcp`: a local MCP server over stdio |
| [conformance](conformance) | Cases and a runner that tests any implementation through a command |

## Development

```sh
pnpm install
pnpm build
pnpm test
pnpm conformance
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

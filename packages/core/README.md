# @aquamark/core

The AquaMark format as a library: markers, placement, threads and sidecars,
recipes, links and the rendering profile, as pure functions over text plus a
small storage interface. No runtime dependencies, no network access.

It implements the Writer level of [AquaMark 0.1](../../spec/spec.md). The
[`aquamark` command](../cli) and the [MCP server](../mcp) are built on it.

Status: 0.1, unstable. Node 22 or newer.

## Use

```js
import { markers, placement } from "@aquamark/core";

const doc = "# Launch\n\nThe launch moves to the second week of May.\n";
const quote = "the second week of May";
const start = doc.indexOf(quote);

const edit = placement.addComment(doc, { start, end: start + quote.length }, markers.mintToken());
// edit.text: "... moves to <!--mica:c:TOKEN-->the second week of May<!--/mica:c:TOKEN-->."

markers.strip(edit.text) === doc; // true
```

## Entry points

| Import | What it holds |
|---|---|
| `@aquamark/core` | The shared types, and every module below as a namespace |
| `@aquamark/core/markers` | Scan, pair, strip, accept, reject and remove markers (spec 4) |
| `@aquamark/core/placement` | Where a marker may go, and adding comments and suggestions (spec 5) |
| `@aquamark/core/threads` | Thread lines, folding, sidecars and merging copies (spec 6 to 8) |
| `@aquamark/core/recipes` | Recipe blocks, schedules, the approval hash and run limits (spec 9) |
| `@aquamark/core/links` | Finding and resolving links and fragments (spec 10) |
| `@aquamark/core/render` | The rendering profile and the chart policy, as validation (spec 11) |
| `@aquamark/core/node` | A thread store over the local file system |

Everything except `@aquamark/core/node` runs without file system access.

## License

MIT

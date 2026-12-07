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

Read the full specification in [spec/spec.md](spec/spec.md), or the one-page
version for software agents in [spec/ai-spec.md](spec/ai-spec.md).

## An example

Nothing is published to a package registry yet, so build from source (Node 22
or newer, pnpm):

```sh
pnpm install && pnpm build
aquamark() { node "$PWD/packages/cli/bin/aquamark" "$@"; }
```

Then, in a folder of Markdown files:

```sh
# Ines asks a question about a sentence. The command prints the thread token.
aquamark comments add Launch.md --quote "the second week of May" \
  --body "Does this still hold?" --actor "Ines Okafor"

# An agent answers on Tomas's behalf, in another process, at another time.
aquamark comments reply Launch.md --thread <token> \
  --body "Yes, the venue confirmed it." --actor "Tomas Reyes" --via "planning-helper"

# Ines resolves the thread, then suggests a change and accepts it.
aquamark comments resolve Launch.md --thread <token> --actor "Ines Okafor"
aquamark suggest add Launch.md --quote "ten teams" --with "twelve teams" --actor "Ines Okafor"
aquamark suggest accept Launch.md --thread <token> --actor "Ines Okafor"

# Validate a whole folder, for example in CI: exit 0 clean, 1 problems, 2 usage.
aquamark check .
```

Every write needs `--actor`; `--via` names the agent writing for that person.
See [packages/cli/README.md](packages/cli/README.md) for every command and its
JSON output, and [packages/mcp/README.md](packages/mcp/README.md) for the
server.

## What is here

| Path | What it is |
|---|---|
| [spec/spec.md](spec/spec.md) | The specification, version 0.1 |
| [spec/ai-spec.md](spec/ai-spec.md), [llms.txt](llms.txt) | The format on one page, for software agents |
| [packages/core](packages/core) | `@aquamark/core`: the format as pure functions, with no runtime dependencies |
| [packages/cli](packages/cli) | `@aquamark/cli`: the `aquamark` command, and its operations as a library |
| [packages/mcp](packages/mcp) | `@aquamark/mcp`: a local MCP server over stdio |
| [skills/aquamark](skills/aquamark/SKILL.md) | A skill file that teaches an agent to review through the command or the server |
| [evals](evals) | An offline learnability eval: tasks, a scorer and recorded runs |
| [conformance](conformance) | Cases and a runner that test any implementation through a command |

## What works

- **Markers** (spec 4): parsing, pairing, orphans, and strip, shape, accept,
  reject and remove as pure functions.
- **Placement** (spec 5): comment anchors and suggestions that respect tables,
  code spans, code fences, math and whole tokens, or refuse with a reason.
- **Threads and sidecars** (spec 6 to 8): folding, every line kind, the
  bounds, sidecar lookup including re-linking by token and the ambiguous case,
  append with read-back, conflict-copy merge, claims.
- **Recipes** (spec 9): parsing and validation, the approval hash, what a run
  may do, and removal for print and export. Approvals are kept under the
  user's config directory, never in the tree.
- **Links** (spec 10): every form, resolution inside a tree, heading and code
  block fragments. Host id links report `needs_host`.
- **Rendering profile** (spec 11): fences, alerts, footnotes, checkbox cells,
  math, the chart policy and table-break mending, as validation only.
- **The command-line tool**: every command in its README, including
  conversion to and from CriticMarkup (`{++ ++}`, `{-- --}`,
  `{~~ ~> ~~}`, `{>> <<}`, `{== ==}`) with a documented list of what each
  direction loses.
- **The MCP server**: the same operations as tools over stdio, plus the agent
  spec as a resource and a prompt.
- **Conformance**: the reference implementation passes every case, with no
  expected failures; see [the report](conformance/reports/aquamark-js.md).
- **Independence**: CI installs only the packed packages in a clean container
  with no network, runs a full review through them, and checks that they hold
  no host-specific code.

## What does not work yet

- **Nothing runs recipes.** The format declares them and the tools check and
  approve them; a runner that acts on a schedule is out of scope for 0.1.
- **Markers at the start of a line**; see "Known limitations" below.
- **No claim command.** The tools respect claims (spec 8.4, experimental),
  but neither the command nor the server writes one.
- **Time zones** in recipes are checked against the Zone and Link names of
  the IANA Time Zone Database, release 2026f, shipped with the core library,
  so a recipe is valid or invalid the same way on every machine. A runtime
  whose own time zone data cannot compute times in a valid zone makes no
  recipe invalid; a run of it is skipped with `zone_unsupported` (spec 9.3).
- **Not published.** No package is on a registry yet.

## Known limitations

- **A marker at the start of a line changes how a renderer that does not
  know AquaMark shows that line.** In the base syntax an HTML comment that
  opens a line starts an HTML block, and since every marker closes on the same
  line, the block is that one line. Its emphasis, links and code spans show as
  literal characters, and the paragraph around it splits in two. Indenting the
  marker by up to three spaces does not help. Markers inside a line, in a
  heading's text or in a table cell are not affected.
- **The tools write such a marker in two cases.** A suggestion whose text
  starts a line (a paragraph's first or continuation line, a list item, a
  quoted line) puts its first marker there, whatever its shape. A comment on
  the very first characters of a document leaves its opening marker at the
  start of line 1. Any other comment that would open a line has its opening
  marker moved to the end of the previous line, so its anchor can begin on
  that line, even in the previous paragraph or list item.
- **Formatters can make the split permanent.** The Markdown formatters
  tested keep every marker byte for byte, but each of them adds a blank
  line next to a line that a marker opens, so the paragraph stays split
  after the suggestion is accepted or rejected.
- **Some editors damage markers.** Of the rich-text editors tested, one
  escapes every marker when it saves (`&#60;!--mica:...`) and another drops
  them all when it loads, leaving a pending replacement's old and new text
  run together. Neither is reported as an error. Try an editor on a copy
  before using it on documents under review.
- **Renderers that do not pass raw HTML through** either show every marker
  as text or, if they leave raw HTML out, drop the text of a line a marker
  opens.

## Development

```sh
pnpm install
pnpm build
pnpm lint && pnpm typecheck && pnpm test
pnpm conformance
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

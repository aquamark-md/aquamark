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

- **Markers** (spec 4): parsing, pairing, orphans, guards, and strip, shape,
  accept, reject and remove as pure functions.
- **Placement** (spec 5): comment anchors and suggestions that respect tables,
  code spans, code fences, math and whole tokens, or refuse with a reason, and
  a guard before a marker that opens a line.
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

- **The recipe runner is not a sandbox.** `aquamark recipes run` runs each
  due, approved recipe with a program you supply, then checks the files in the
  tree root against the limits of spec 9.3 and undoes a run that broke one. It
  verifies and reverts inside the root only: it cannot see what the program
  does outside the root. Call it from the operating system's scheduler, for
  example with a crontab line that checks every 15 minutes:
  `*/15 * * * * cd $HOME/notes && aquamark recipes run . --actor "Ines Okafor" -- $HOME/bin/update-agent`.
  See [packages/cli/README.md](packages/cli/README.md#running-recipes).
- **Claims are experimental** (spec 8.4). The command and the server write
  and release them, and the earliest live claim holds a comment, but on
  storage that syncs between machines they are best effort.
- **Time zones** in recipes are checked against the Zone and Link names of
  the IANA Time Zone Database, release 2026f, shipped with the core library,
  so a recipe is valid or invalid the same way on every machine. A runtime
  whose own time zone data cannot compute times in a valid zone makes no
  recipe invalid; a run of it is skipped with `zone_unsupported` (spec 9.3).
- **Not published.** No package is on a registry yet.

## Known limitations

- **A marker at the start of a line needs a guard.** In the base syntax an
  HTML comment that opens a line starts an HTML block, so a renderer that does
  not know AquaMark shows that line's emphasis, links and code spans as
  literal characters and splits the paragraph around it. The tools write a
  guard, `&#8288;`, before such a marker (spec 4.6), and the line renders as
  usual. Files written before the guard, or by hand, may lack it: `check`
  reports each such marker as an `unguarded_marker` warning, and
  `aquamark repair <doc>` adds the missing guards.
- **Formatters can make the split permanent.** The Markdown formatters
  tested keep every marker byte for byte, but each of them adds a blank
  line next to a line that an unguarded marker opens, so the paragraph
  stays split after the suggestion is accepted or rejected.
- **Some editors damage markers.** Of the rich-text editors tested, one
  escapes every marker when it saves (`&#60;!--mica:...`) and another drops
  them all when it loads, leaving a pending replacement's old and new text
  run together. Neither is reported as an error. Try an editor on a copy
  before using it on documents under review.
- **Renderers that do not pass raw HTML through** either show every marker
  as text or, if they leave raw HTML out, drop the text of a line a marker
  opens.
- **Markdown only.** Markers are HTML comments, which files whose names end
  in `.mdx` do not accept. The tools refuse to write markers into such a
  file, and `check` reports any marker found in one.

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

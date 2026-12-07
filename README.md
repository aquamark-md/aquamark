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

## Install

The packages are on the npm registry: `@aquamark/core`, `@aquamark/cli`,
`@aquamark/mcp` and `@aquamark/codemirror`, an editor extension. They need
Node 22 or newer.

The command, `aquamark`:

```sh
npm install --global @aquamark/cli
aquamark --version

# Or run it once without installing:
npx --yes @aquamark/cli check .
```

The MCP server, `@aquamark/mcp`, speaks MCP over stdio. A host starts it as a
local command and talks to it on its standard input and output. For example,
in a host's JSON configuration:

```json
{
  "mcpServers": {
    "aquamark": {
      "command": "npx",
      "args": ["--yes", "@aquamark/mcp"]
    }
  }
}
```

The library, `@aquamark/core`, with no runtime dependencies:

```sh
npm install @aquamark/core
```

```js
import { markers } from "@aquamark/core";

markers.strip(text); // the document without its markers
```

## The review app

`@aquamark/desk` is a small web app for reviewing a folder of documents:
comment, suggest changes, decide on them, resolve threads, check links and
look at recipes, all written to plain files in the format. Run it on your own
computer (Node 22 or newer):

```sh
npx --yes @aquamark/desk path/to/folder
```

It serves the app on 127.0.0.1 only, through a printed address that works
once. Until the package is published, build the repository and run
`node packages/desk/bin/aquamark-desk path/to/folder` instead. A hosted
version that runs entirely in the browser, with nothing uploaded, is coming
at https://aquamark.ink/app/. See [packages/desk](packages/desk) for what the
app does, what it touches on disk and how it is secured.

## An example

In a folder of Markdown files:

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

# Add the guards that an older or hand-written file lacks; check warns about each.
aquamark repair Notes.md --actor "Ines Okafor"
```

Before an agent answers a comment, it claims it, so that two agents do not
both answer. The comment's id is in `comments list --json`:

```sh
# Prints the claim's id and "holder", or "not_holder" when an earlier claim holds.
aquamark comments claim Launch.md --comment <comment id> \
  --actor "Tomas Reyes" --via "planning-helper"

# Gives the comment back without answering it.
aquamark comments release Launch.md --claim <claim id> \
  --actor "Tomas Reyes" --via "planning-helper"
```

A `mica-recipe` block runs only after a person approves its exact text, and
only through a program you supply:

```sh
aquamark recipes approve Launch.md --actor "Ines Okafor"

# Lists the approved recipes that are due now, and changes nothing.
aquamark recipes due .

# Runs each due recipe with the program, then checks and, if needed, undoes it.
aquamark recipes run . --actor "Ines Okafor" -- ./update-agent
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
  code spans, code fences, math, front matter, HTML and component tags (also
  over several lines of a block quote; an unclosed tag is refused) and whole
  tokens, or refuse with a reason, and a guard before a marker that opens
  a line. Markers stay after a line's opening syntax: a heading's `#`, a
  quote's `>`, a list marker or a task box.
- **Threads and sidecars** (spec 6 to 8): folding, every line kind, the
  bounds, sidecar lookup including re-linking by token and the ambiguous case,
  append with read-back, conflict-copy merge, claims in which the earliest
  live claim holds a comment.
- **Recipes** (spec 9): parsing and validation, time zone names checked
  against a pinned list (release 2026f of the IANA Time Zone Database), the
  approval hash, when a recipe is due, what a run may do, and removal for
  print and export. `recipes run` runs each due recipe with a program you
  supply, then checks the tree root against the limits of spec 9.3 and undoes
  a run that broke one. Approvals, run records and locks are kept under the
  user's config directory, never in the tree.
- **Links** (spec 10): every form, resolution inside a tree, heading and code
  block fragments. A relative link to any file under the root resolves by
  name, Markdown or not; `check` never reads a file that is not Markdown to
  resolve one, and checks fragments only on Markdown documents. Host id links
  report `needs_host`.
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

- **Claims are experimental** (spec 8.4). On storage that syncs between
  machines they are best effort: two agents on two machines can each read
  back only their own claim, and both answer.
- **Nothing starts the runner.** It decides what is due when it is started,
  so something must start it. Call it from the operating system's scheduler,
  for example with a crontab line that checks every 15 minutes:
  `*/15 * * * * cd $HOME/notes && aquamark recipes run . --actor "Ines Okafor" -- $HOME/bin/update-agent`.
  See [packages/cli/README.md](packages/cli/README.md#running-recipes).

## Known limitations

- **The recipe runner is not a sandbox.** It verifies and reverts inside the
  tree root only: it cannot see what the program does outside the root, such
  as other folders, the network or other processes. Give the program only the
  access you would give it without the runner.
- **A runtime's own time zone data may lag the pinned list.** A recipe whose
  zone is on the list but that the runtime cannot compute stays valid; a run
  of it is skipped with `zone_unsupported` (spec 9.3).
- **A marker at the start of a line needs a guard.** In the base syntax an
  HTML comment that opens a line starts an HTML block, so a renderer that does
  not know AquaMark shows that line's emphasis, links and code spans as
  literal characters and splits the paragraph around it. The tools write a
  guard, `&#8288;`, before such a marker (spec 4.6), and the line renders as
  usual. Files written before the guard, or by hand, may lack it: `check`
  reports each such marker as an `unguarded_marker` warning, and
  `aquamark repair <doc>` adds the missing guards. The guard renders as
  nothing but is still a character, so text copied from the rendered page
  holds it. A marker alone on its line inside a paragraph gets no guard, and
  still splits that paragraph in such a renderer.
- **Formatters can make the split permanent.** The Markdown formatters
  tested keep every marker byte for byte, but each of them adds a blank
  line next to a line that an unguarded marker opens, so the paragraph
  stays split after the suggestion is accepted or rejected. They add none
  next to a guarded marker.
- **Some editors damage markers.** Of the rich-text editors tested, one
  escapes every marker when it saves (`&#60;!--mica:...`) and another drops
  them all when it loads, leaving a pending replacement's old and new text
  run together. Neither is reported as an error. Try an editor on a copy
  before using it on documents under review.
- **Renderers that do not pass raw HTML through** either show every marker
  as text or, if they leave raw HTML out, drop the text of a line a marker
  opens.
- **A suggestion that changes a line's opening syntax shows wrongly while
  pending.** A suggestion that keeps a line's syntax, such as `# Launch week`
  to `# Launch day`, suggests only the text after the `#`. One that changes
  the syntax itself, such as a heading's level, a list marker, or adding or
  removing a whole block, is written as given, with its markers before the
  syntax (spec 5, rule 11). Until it is accepted or rejected, a renderer that
  does not know AquaMark shows that line as other text: `# Launch week` to
  `## Launch week` shows as one paragraph, `# Launch week## Launch week`.
  Accepting or rejecting it gives the right heading.
- **Markdown only.** Markers are HTML comments, which files whose names end
  in `.mdx` do not accept. The tools refuse to write markers into such a
  file, and `check` reports any marker found in one. Links to such a file
  still resolve.
- **Indented code blocks are not recognised.** Placement keeps markers out
  of fenced code blocks, but not out of a block of lines indented by four
  spaces, where a marker shows as literal text. Use a fenced code block in
  documents under review.
- **Text that looks like the start of a tag is treated as one.** At the end
  of a paragraph, text such as `if a<b then` reads as the start of a tag that
  never closes, and the tools refuse to place a marker in it
  (`inside_tag`). Select text before the `<` instead.

## Development

To work on the tools, build them from source (Node 22 or newer, pnpm):

```sh
pnpm install
pnpm build
pnpm lint && pnpm typecheck && pnpm test
pnpm conformance
```

To run the command you just built instead of the published one, from the
repository's root:

```sh
aquamark() { node "$PWD/packages/cli/bin/aquamark" "$@"; }
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT. See [LICENSE](LICENSE) and [NOTICE](NOTICE).

# @aquamark/cli

The `aquamark` command: check documents, comment, suggest, accept and reject,
manage recipes, and convert to and from CriticMarkup, using only files.
It implements the Reviewer level of [AquaMark 0.1](../../spec/spec.md) on top
of [@aquamark/core](../core).

Status: 0.1, unstable. Node 22 or newer.

## Commands

Every path is relative to the current directory. `--root <dir>` sets the tree
root (default: the current directory); nothing resolves outside it. Every
command takes `--actor <name>`, `--via <agent>` and `--json`.

```text
aquamark --version                          package version and format version, e.g. "aquamark 0.1.0 (format 0.1)"
aquamark --help
aquamark check <path>... [--json]
aquamark repair <doc> --actor <name> [--json]
aquamark comments list <doc> [--all] [--json]
aquamark comments add <doc> --quote <text> [--occurrence <n>] --body <text> --actor <name> [--via <agent>]
aquamark comments reply <doc> --thread <token> --body <text> --actor <name> [--via <agent>]
aquamark comments resolve <doc> --thread <token> --actor <name> [--via <agent>]
aquamark comments reopen <doc> --thread <token> --actor <name> [--via <agent>]
aquamark comments claim <doc> --comment <id> [--ttl <seconds>] --actor <name> --via <agent>
aquamark comments release <doc> --claim <id> --actor <name> --via <agent>
aquamark suggest add <doc> --quote <text> --with <text> [--occurrence <n>] [--body <text>] --actor <name> [--via <agent>]
aquamark suggest add <doc> --quote <text> --delete [--occurrence <n>] [--body <text>] --actor <name> [--via <agent>]
aquamark suggest add <doc> (--after|--before) <text> --insert <text> [--occurrence <n>] [--body <text>] --actor <name> [--via <agent>]
aquamark suggest accept <doc> --thread <token> --actor <name> [--via <agent>]
aquamark suggest reject <doc> --thread <token> --actor <name> [--via <agent>]
aquamark recipes list <path>... [--json]
aquamark recipes approve <doc> --actor <name>
aquamark recipes status <doc> [--json]
aquamark convert <doc> --to criticmarkup [--output <file> --actor <name>]
aquamark convert <doc> --from criticmarkup [--output <file>] --actor <name> [--via <agent>]
```

### Writing

- **Actor.** Every write needs `--actor <name>`, the person the lines are
  attributed to, and refuses without one (exit 2). `--via <agent>` names the
  agent writing on that person's behalf. Lines carry
  `"actor": {"name": ..., "via": ...}`. Both are claims (spec 7.3).
- **Quotes.** `--quote` is raw document text, Markdown syntax included. It
  selects the first appearance, or the n-th with `--occurrence <n>`. An
  appearance that starts or ends inside a marker is not counted. `--after` and
  `--before` select the same way and insert at the end or start of the match.
- **Bodies.** `--body -` reads the body from standard input; trailing line
  breaks are dropped. A body holds at most 4,000 characters (spec 7.5).
- **Placement.** Markers go where spec 5 allows: a comment never splits a
  table's structure or a code span, and a suggestion that would cut a link,
  URL, code span or HTML comment takes the whole token. A suggestion inside
  another suggestion is refused.
- **Guards.** A marker stays where the selection starts and ends, even at the
  start of a line. When a marker the command writes begins a line's content
  (only indentation, block-quote markers and a list marker before it) and
  text follows it on that line, the command writes a guard, `&#8288;`, just
  before it (spec 4.6 and 5): without it, a renderer that does not know
  AquaMark would show that line's Markdown unformatted and split its
  paragraph. Accept, reject and convert remove a marker's guard with it. The
  command never adds or removes the guard of a marker it is not writing or
  removing; `repair` does that, when asked.
- **One edit at a time.** A command that changes a document re-reads it just
  before writing and refuses with `stale_document` if it changed since the
  command read it (spec 8.5). The document is written first, then the thread
  lines; if the lines cannot be written, the document is put back.
- **Append only.** Thread lines are appended and read back (spec 8.2). The
  sidecar and its manifest are created on first need.
- **Thread lines written.** `comments add` writes an `anchor` line (the
  quote, the heading above it and the shape) and a `comment` line.
  `suggest add` writes an `anchor` line and, with `--body`, a `comment` line;
  the anchor's `quote` is the old text of a replacement or deletion and the new
  text of an insertion. `reply` writes a `comment`, `resolve` a `resolve`,
  `reopen` a `reopen`. Resolving a resolved thread, or reopening an open one,
  writes nothing.
- **Accept and reject resolve.** `suggest accept` applies the suggestion to
  the document (spec 4.4) and appends an `accept` line, then a `resolve` line
  if the thread was open: a decided suggestion is settled. `suggest reject`
  does the same with a `reject` line. Reopen the thread to go on talking. A
  suggestion that already has a decision is refused (`already_decided`).
- **Claims** (spec 8.4, experimental). Claims decide which agent answers a
  comment: the earliest live claim holds it. A claim is live from its `ts` for
  `ttl_s` seconds, until it is released by its own actor, or until its own
  actor next comments in the thread; when it ends, the next earliest live
  claim holds.
  - `comments claim --comment <id>` appends a `claim` line on that comment
    (`--ttl`, a whole number of seconds from 1 to 86400, default 1800), reads
    the file back, and prints the claim's id and `holder` when this actor now
    holds the comment, or `not_holder` when an earlier claim does. Both exit
    0: the claim was written either way. An agent answers only after
    `holder`. The claim needs `--via` (`via_required`, exit 2); an unknown
    comment id is `comment_not_found`.
  - `comments release --claim <id>` appends a `release` line. Only the
    claim's own actor, the same `--actor` and `--via`, may release it; anyone
    else is refused with `not_claimant`. A claim that has already ended is
    left alone and prints `already ended`. Needs `--via`; an unknown claim id
    is `claim_not_found`.
  - A reply written with `--via` (by an agent) is refused with `claimed`
    while a different actor holds one of the thread's comments: it goes
    through only when the replier is the holder or no claim is live. A
    person replying without `--via` is never held back. A reply ends the
    replier's own claims in the thread.
  - On storage that syncs between machines claims are best effort: two
    agents can each see only their own claim until the copies merge.
- **Ambiguous sidecars.** When more than one sidecar qualifies (spec 6.3),
  every command that needs it refuses with `ambiguous_sidecar` until a person
  chooses.

`comments add` and `suggest add` print the new thread's token. The other
writes print the token and what happened, for example `q7Lw2RtY9pXa resolved`.

### Exit codes

| Code | Meaning |
|---|---|
| 0 | Success; for `check`, no problems (warnings alone do not fail) |
| 1 | Problems found (`check`), or the operation was refused or failed |
| 2 | Usage error: unknown command or option, missing actor, missing or contradictory options |

Errors are one line on standard error, ending with a stable code in brackets,
for example `aquamark: the quote does not appear in the document [quote_not_found]`.
With `--json`, the error is also printed on standard output as
`{"error": {"code": "...", "message": "..."}}`. Errors never contain document
text, comment bodies or names.

## JSON output

The shapes below are stable within 0.x minor versions: fields may be added,
not renamed or removed.

### `comments list --json`

```json
{
  "doc": "notes/Launch.md",
  "sidecar": "notes/.mica/k3J9qzPl2Xa1",
  "skipped": 0,
  "threads": [
    {
      "thread": "q7Lw2RtY9pXa",
      "status": "open",
      "state": "anchored",
      "shape": "comment",
      "text": "the second week of May",
      "suggestion": null,
      "anchor": {"quote": "the second week of May", "heading": "Launch", "shape": "comment", "ts": "...", "actor": {"name": "..."}},
      "detached": null,
      "decision": null,
      "comments": [{"id": "...", "actor": {"name": "...", "via": "..."}, "ts": "...", "body": "...", "editedTs": null,
                    "holder": {"claim": "<claim id>", "actor": {"name": "...", "via": "..."}}, "until": "2026-03-14T09:35:00Z"}],
      "claims": [{"id": "...", "of": "<comment id>", "actor": {"name": "..."}, "ts": "...", "ttl_s": 1800, "active": true}]
    }
  ]
}
```

- `status`: `open` or `resolved`. Without `--all`, only open threads.
- `state`: `anchored` when the token has a marker pair in the document,
  otherwise `detached`.
- `shape`: `comment`, `point`, `insert`, `delete` or `replace`: from the
  markers when anchored, else from the `anchor` line, else null.
- `text`: an anchored comment's text, markers removed; otherwise null.
- `suggestion`: `{"kind", "deleted", "inserted"}` for an anchored suggestion.
- `decision`: `{"kind": "accept" | "reject", "shape", "ts", "actor"}` or null.
- `comments[].holder`: the claim that holds the comment now (spec 8.4), as
  `{"claim", "actor"}`, and `comments[].until` when that claim ends. Both are
  null when no claim on the comment is live.
- `claims[].active`: whether that claim is live now. Several claims on one
  comment can be live; the holder is the earliest of them.
- `sidecar` is null when the document has none; `skipped` counts malformed
  lines (spec 7.4). A token with markers but no lines is listed as an open
  thread with no comments.

### Writes (`--json`)

```json
{"doc": "notes/Launch.md", "thread": "q7Lw2RtY9pXa", "sidecar": "notes/.mica/k3J9qzPl2Xa1",
 "lines": ["<id>", "<id>"], "documentChanged": true, "status": "open", "shape": "comment"}
```

`lines` holds the ids of the lines appended, empty when nothing needed to
change. `shape` is present for new and decided suggestions and new comments.

`comments claim --json` adds the claimed `comment`, the new `claim` id, its
`ttl_s`, `holder` (true when this actor now holds the comment) and `heldBy`,
the holder after the read-back as `{"claim", "actor", "until"}`, or null.
`comments release --json` adds `claim` and `released` (false when the claim
had already ended and nothing was written).

### `check --json`

```json
{"documents": 3, "sidecars": 1, "problems": [{"file": "notes/Launch.md", "line": 12, "code": "broken_link", "detail": null}],
 "warnings": [{"file": "notes/Launch.md", "line": 4, "code": "unguarded_marker", "detail": null}]}
```

`line` is 1-based, or null for a problem with a whole file. `detail` is a
machine-readable class (a parse reason, a chart violation), never content.

| Code | File | Meaning |
|---|---|---|
| `orphan_marker` | document | A marker with no partner (spec 4.2) |
| `ambiguous_sidecar` | document | More than one sidecar qualifies (spec 6.3); `detail` is the count |
| `manifest_needs_repair` | document | Its sidecar was found by thread token, not by manifest |
| `malformed_manifest` | manifest | Missing, not JSON, breaking spec 6.2, or naming another key |
| `sidecar_without_document` | manifest | Names a missing document and no checked document claims it |
| `file_too_large` | thread file | Over 2 MiB (spec 7.5); not read |
| `malformed_line` | thread file | A line readers skip (spec 7.4); `detail` is the error class |
| `line_over_bound` | thread file | A body, quote or heading over its bound (spec 7.5) |
| `invalid_line` | thread file | A line a Writer would refuse (spec 7.1); `detail` lists `key:problem` |
| `duplicate_line_id` | thread file | A line reusing an earlier line's `id` |
| `recipe_invalid` | document | The recipe block does not parse (spec 9.1); `detail` is the reason |
| `broken_link`, `ambiguous_link`, `outside_link` | document | A link that does not resolve (spec 10.2) |
| `unknown_section` | document | A link to a heading or code block that does not exist |
| `chart_policy` | document | A `vega-lite` fence breaks the chart policy; `detail` is the violation |

Warnings are listed apart from problems and never make `check` fail: the
file is valid, but a tool should fix it. Without `--json`, a warning's line
reads `notes/Launch.md:4: warning: unguarded_marker`, and the summary on
standard error counts problems and warnings.

| Warning | File | Meaning |
|---|---|---|
| `unguarded_marker` | document | A marker that begins a line's content, with text after it on that line, has no guard (spec 4.6, spec 5 rule 7). `repair` adds it. |

Host id links (`mica://doc/...`) need a host and are not problems; nor are
unsupported link forms. Folders are walked for `.md` files, skipping hidden
folders (the sidecar folder among them) and `node_modules`; every sidecar in a
visited folder is checked.

### `repair`

`aquamark repair <doc> --actor <name>` adds a guard before every marker of the
document that needs one and has none, whoever wrote it, and changes nothing
else: no other byte of the document, and no thread line. It needs `--actor`,
like every write, and refuses with `stale_document` if the document changed
while it ran. It reports what it changed by count only, as `2 guards added`
or `no guards missing`; with `--json`:

```json
{"doc": "notes/Launch.md", "guardsAdded": 2, "documentChanged": true}
```

### `recipes status --json` and `recipes list --json`

```json
{"doc": "ops/Standup.md", "status": "approved", "line": 3, "hash": "<sha-256 hex>", "reason": null,
 "schedule": {"every": "mon wed", "by": ["08:45"], "timezone": "America/New_York", "scope": "doc", "changes": "edit", "notify": 2},
 "summary": "every mon wed by 08:45 America/New_York, scope doc, changes edit, notify 2"}
```

`recipes list` prints `{"recipes": [...]}` with one such entry per document
that has a recipe block. `status` is:

| Status | Meaning |
|---|---|
| `approved` | An approval matches the block's current text |
| `changed` | The document has approvals, but none for this text: the block changed since |
| `not_approved` | No approval for this document |
| `invalid` | The block does not parse; `reason` says why |
| `none` | The document has no recipe block |

`notify` is a count: addresses are not printed. Without `--json`,
`recipes status` prints the status word alone.

## Approvals

`recipes approve` records the approval hash of spec 9.2 (SHA-256 of the
block's exact text, line endings normalized) outside the tree, in
`approvals.jsonl` in the user's config directory:

1. `$AQUAMARK_CONFIG_DIR`, when set;
2. else `$XDG_CONFIG_HOME/aquamark`;
3. else, on Windows, `%APPDATA%\aquamark`;
4. else `~/.config/aquamark`.

Each line is `{"root": "<absolute tree root>", "document": "<path in the
tree>", "hash": "...", "actor": {"name": "..."}, "ts": "..."}`, appended and
read back. The command refuses when that directory is inside the tree
(`config_in_tree`), when the block does not parse, and when `--via` is given:
approval is a person's own act, never an agent's (`agent_approval`). Nothing
in this package runs a recipe.

## Converting to and from CriticMarkup

CriticMarkup marks changes with braces: `{++insert++}`, `{--delete--}`,
`{~~old~>new~~}`, `{>>comment<<}` and `{==highlight==}`. `--to` and
`--from` take `criticmarkup`; `critic` is accepted as a short form.

`convert <doc> --to criticmarkup` prints the converted document, or writes it with
`--output <file>`. Each anchored suggestion becomes its construct, each
comment anchor a highlight, and each of the thread's comments a comment block
right after it. Writing `--output` is a write, so it needs `--actor`; it never
replaces an existing file. The document and its sidecar are not changed. A
summary of what was not carried over goes to standard error as counts.

`convert <doc> --from criticmarkup --actor <name>` turns each construct into
markers placed under spec 5 and a new thread attributed to the actor, with an
`anchor` line and one `comment` line per comment block that follows the
construct directly. A comment block with no construct right before it becomes
a point comment; further blocks right after it become replies. The document is
rewritten in place, or written to `--output` (never over an existing file).
It prints the new tokens.

A suggestion and a comment survive a round trip: the document's text and the
suggestion's shape come back the same, with new tokens.

### What `--to criticmarkup` loses

- **Actors, `via` and times.** CriticMarkup has no author or time.
- **Line ids, tokens and the sidecar.** New tokens are minted on the way back.
- **Thread state.** Open or resolved, decisions, claims, edits and deletes
  (only each comment's current body is kept), and `anchor` and `detached`
  lines.
- **Detached threads.** Threads with no markers in the document have nowhere
  to go and are left out.
- **Replies as replies.** Every comment becomes a comment block in a row; on
  the way back they become one thread's comments, all by the converting actor.
- **Nesting.** CriticMarkup does not nest. A comment anchor that encloses
  or overlaps another construct loses its highlight; its comments become
  comment blocks where the anchor began. A suggestion that overlaps another
  suggestion loses its markers, keeping its text.
- **Orphan markers**, which are dropped.
- **Text that already holds a CriticMarkup delimiter** is copied as it is, so the
  other side may misread it (counted as `delimiterConflicts`).
- **Comment blocks on a comment with no comments.** A comment anchor whose
  thread has no comments becomes a bare highlight, and a point comment with no
  comments disappears.

### What `--from criticmarkup` loses or refuses

- **Authors and times** written by the other tool: every line is attributed to
  `--actor` and `--via`, at the time of conversion.
- **Nesting** is refused (`critic_nesting`), as is a substitution without
  `~>` (`critic_malformed`); the error names the line. Nothing is written.
- **Unclosed constructs** stay as plain text, counted on standard error.
- **Placement.** Markers follow spec 5, so a construct that would cut a link
  or a code span grows to cover it, and one that cannot be placed (for example
  across table cells) stops the conversion with the placement reason.
- **Code.** Constructs inside fenced code blocks and inline code spans are
  text, not changes. Indented code blocks are not recognised.
- **Highlights without a comment** become comment anchors with an `anchor`
  line and no comment. Comment bodies are trimmed; empty ones are dropped. A
  construct that changes nothing (`{~~a~>a~~}`) is dropped, keeping its text.
- **Adjacent deletion and insertion** (`{--a--}{++b++}`) stay two threads; only
  `{~~a~>b~~}` becomes a replacement.

## The library: `@aquamark/cli/ops`

Every command is a thin layer over an async function in
[`src/ops`](src/ops/index.ts), exported as `@aquamark/cli/ops` with types, so
other tools (the MCP server) run the same code:

```ts
import { openWorkspace, addComment, listComments } from "@aquamark/cli/ops";

const ws = await openWorkspace("/path/to/tree");
const { thread } = await addComment(ws, {
  doc: "notes/Launch.md",
  quote: "the second week of May",
  body: "Is the venue confirmed?",
  actor: { name: "Ines Okafor", via: "desk-agent" },
});
const { threads } = await listComments(ws, { doc: "notes/Launch.md", all: true });
```

Operations take a `Workspace` (an absolute root and a `FileStore`) and plain
options, return the objects printed by `--json`, and throw `AquaMarkError`
with a stable `code`. A `UsageError` (a subclass) is a mistake in the call;
the command exits 2 for those and 1 for every other code. The functions are
`check`, `listComments`, `addComment`, `replyComment`, `resolveThread`,
`reopenThread`, `claimComment`, `releaseClaim`, `addSuggestion`, `acceptSuggestion`, `rejectSuggestion`,
`listRecipes`, `recipeStatus`, `approveRecipe`, `convertToCritic` and
`convertFromCritic`, plus the pure `toCritic`, `fromCritic` and `parseCritic`.

## The program name

The program name in `--version`, the usage text, the config directory and its
environment variable comes from the repository's `NAME` file. The build runs
`scripts/generate-meta.mjs`, which reads `NAME` and this package's version and
writes `src/meta.generated.ts` (not committed). The built package carries both
values, so an installed copy never needs `NAME` at run time.

## Development

```sh
pnpm build                        # generates the name module, then compiles
pnpm test                         # from the repository root; spawns bin/aquamark
node packages/cli/bin/aquamark --version
```

The tests run every command end to end in temporary folders, including two
actors replying to one thread from two processes, and replay the eval's
recorded careful run (`evals/recorded/all-correct`) through the command and
score it with `evals/score.mjs`.

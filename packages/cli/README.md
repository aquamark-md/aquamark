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
aquamark recipes due <path>... [--at <time>] [--json]
aquamark recipes run <path>... --actor <name> [--via <agent>] [--timeout <seconds>] [--dry-run] -- <program> [arguments]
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
  URL, code span, HTML comment or tag takes the whole token. A suggestion inside
  another suggestion is refused.
- **Other tools' syntax.** No marker goes in front matter (a first line `---`
  up to the next `---` line): a comment that starts there starts at the body,
  and anything else there is refused with `inside_front_matter`. No marker
  goes inside a tag such as `<Callout type="tip">`, even one spread over the
  lines of a block quote: a comment grows to the whole tag. When a tag's
  closing `>` is missing before its paragraph ends, a comment or suggestion
  with an end anywhere from just after its `<` to the end of that paragraph
  is refused with `inside_tag`. A fenced code block is never changed,
  whatever its info string.
- **Markdown only.** Writing a marker into a file whose name ends in `.mdx`,
  in any case (`comments add`, `suggest add`, `repair`, and `convert --from`
  into such a file), is refused with `unsupported_document` before anything
  is written. Listing, reading, replies, accept, reject and `check` still work.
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
- **Conflict copies** (spec 8.3). A sync tool may leave copies of
  `comments.jsonl` beside it, such as `comments (copy 2).jsonl`: any other
  file in the sidecar's `comments/` folder whose name starts with `comments`
  and ends in `.jsonl`. Reads (`comments list`, `convert --to criticmarkup`)
  show the merge: the union of the lines by `id`, in `ts` order, with any
  line whose `ts` is not a valid time after the rest. Nothing is written by
  a read. The next write to the sidecar first appends to
  `comments.jsonl`, byte for byte and in merge order, each line of a copy
  whose `id` it does not hold, then its own lines. Existing lines never move,
  so the file stays append-only though not sorted as a whole; lines without
  an `id` or a valid `ts` are not carried over; the copies are left in place
  for you to delete once every machine has synced.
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
| 1 | Problems found (`check`), a recipe run failed (`recipes run`), or the operation was refused or failed |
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
| `unsupported_document` | document | A marker in a file whose name ends in `.mdx` (spec 3); one per marker, and nothing else in that file is checked |

Warnings are listed apart from problems and never make `check` fail: the
file is valid, but a tool should fix it. Without `--json`, a warning's line
reads `notes/Launch.md:4: warning: unguarded_marker`, and the summary on
standard error counts problems and warnings.

| Warning | File | Meaning |
|---|---|---|
| `unguarded_marker` | document | A marker that begins a line's content, with text after it on that line, has no guard (spec 4.6, spec 5 rule 7). `repair` adds it. |

Host id links (`mica://doc/...`) need a host and are not problems; nor are
unsupported link forms. A relative link resolves to any file under the root,
whatever its name ends in, such as an `.mdx` file, an image or a file with no
extension; its section is checked only when the target is a Markdown document
(spec 10.2, 10.3). Those other files are found by name and never read for a
link. Folders are walked for `.md` and `.mdx` files, skipping hidden folders
(the sidecar folder among them) and `node_modules`; every sidecar in a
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
approval is a person's own act, never an agent's (`agent_approval`).

## Running recipes

`recipes run` is a scheduler tick and a check on what a program did. It
contains no model and decides nothing about the document: the work is done by
the program you name after `--`, which can be any executable.

**The runner verifies and reverts inside the tree root only. It is not a
sandbox.** The program runs with your rights, and the runner cannot see what
it does outside the root (other folders, the network, other programs), except
that it checks its own approvals file. Run it on trees whose files no one else
writes during a run: a change made by someone else during the run is judged as
the program's, and undone if the run fails.

### When a recipe is due

`recipes due <path>...` lists the recipes under the paths that are due now, or
at `--at <time>` (RFC 3339, such as `2026-12-07T09:00:00Z`), and changes
nothing. The rule is spec 9.5: a recipe's scheduled times come from `every`,
`by` and `timezone` (UTC without one); it is due when a scheduled time lies
after its last run and at or before now, and a recipe that has never run is
due at its first scheduled time after its approval. Missed times collapse into
one run. A time the clocks jump over moves forward by the jump; a time the
clocks pass twice is scheduled once, at its first occurrence.

The last run is the latest `done`, `nothing_to_change` or `failed` run of the
same block text; a skipped run never started, so it does not count. A failed
run counts, so a failing recipe is tried again at its next scheduled time, not
at every tick. The approval is the earliest one recorded for the block's
current text. Changing the block makes it a new recipe: it needs approving
again and has no runs.

```json
{"at": "2026-12-07T09:05:00.000Z", "recipes": [
  {"doc": "ops/Standup.md", "line": 3, "status": "approved", "hash": "<sha-256 hex>", "due": true,
   "for": "2026-12-07T09:00:00.000Z", "next": "2026-12-08T09:00:00.000Z",
   "lastRun": "2026-12-06T09:00:04.120Z", "approved": "2026-12-01T10:12:00.000Z",
   "reason": null, "scope": "doc", "changes": "edit"}]}
```

`for` is the scheduled time a run would be for; `next` the first scheduled
time after now and the last run. `reason` says why a recipe cannot be due:
`not_approved`, `changed`, `invalid` or `zone_unsupported` (the runtime cannot
compute times in the recipe's zone). Without `--json`, only the due recipes are
printed, one per line, and a count goes to standard error. The exit code is 0.

### What a run does

For each recipe under the paths that is approved, unchanged since approval and
due, one at a time:

1. **Lock.** It creates a lock file for the recipe in the config directory. If
   another run holds it, the recipe is `skipped` with `locked`. Under the lock
   it checks again that the recipe is due and its block still matches an
   approval.
2. **Copy.** It copies every file the run may touch into a new temporary
   folder outside the tree: every file directly in the document's folder and,
   for `scope: folder`, directly in each folder inside it, plus every file in
   the `.mica` sidecar folders of those folders. Every other entry in the tree
   is noted by its size, modification time and change time.
3. **Start the program** directly, with no shell, in the tree root, with its
   standard output and standard error discarded. Its environment is the
   command's own plus:

   | Variable | Value |
   |---|---|
   | `AQUAMARK_ROOT` | The tree root's absolute path |
   | `AQUAMARK_DOCUMENT` | The document, relative to the root |
   | `AQUAMARK_SCOPE` | `doc` or `folder` |
   | `AQUAMARK_CHANGES` | `edit` or `suggest` |
   | `AQUAMARK_MAX_CREATED` | `0` or `3` |
   | `AQUAMARK_DUE` | The scheduled time the run is for |
   | `AQUAMARK_ACTOR`, `AQUAMARK_VIA` | `--actor` and `--via`, for the program to put on the lines it writes |

   On standard input it gets a fixed preamble that states the limits of spec
   9.3, then the recipe's instructions.
4. **Stop.** When the program exits, or after `--timeout` seconds (default
   600, at most 86400), or when the command is interrupted, the runner stops
   the program and its process group: it is asked to stop, and killed 2
   seconds later. Anything left in its process group is killed when it exits.
5. **Judge.** It reads the tree again and judges the run with core's
   `judgeRun`: nothing changed outside the scope, and no file other than a
   document (`.md`) and its sidecar; at most 3 documents created, and none
   under `scope: doc`; nothing moved, renamed or deleted; no recipe block
   created, changed or removed; comment files only appended to and manifests
   never changed; and under `changes: suggest`, every changed document, with
   the suggestions the run added rejected and the comment markers it added
   removed, equal to what it was before. It also fails a run whose program
   changed the approvals file, timed out, was interrupted, exited with an
   error, or could not be started.
6. **Undo or keep.** If anything failed, it puts back every copied file that
   changed or went, deletes every file the program created, removes the empty
   folders it created, puts back the approvals file, and records `failed` with
   the class. A change to a file it did not copy cannot be put back; the entry
   counts those in `unrestored`. Otherwise it records `done`, or
   `nothing_to_change` when no file changed.
7. It appends the run line, removes the lock and deletes the copy.

Recipes that are not approved, changed since approval or invalid are reported
as `skipped` with that reason, and not recorded: they are not the runner's to
run. A recipe that is due but locked, or whose zone the runtime cannot compute
with, is `skipped` and recorded. A recipe that is not due is reported with
`outcome: null`.

`--dry-run` reports what would run and changes nothing: it starts no program,
takes no lock and records nothing. It still needs `--actor` and a program, so
the same command line can be tried first.

`--actor` names who started the runs and is recorded in each run line. It is
not checked against what the program writes; the program gets it, and
`--via`, in its environment. `notify` is reported in the `--json` output
for the host to act on; the command contacts nobody, and the text output and
the run lines give only a count.

The exit code is 1 when any run failed, and 0 otherwise, including when
nothing was due or a recipe was skipped.

| Failure class | Meaning |
|---|---|
| `forbidden_action` | A file was deleted, moved or renamed |
| `recipe_change` | A recipe block was created, changed or removed |
| `outside_scope` | A file outside the scope, or a file that is not a document, was created or changed |
| `sidecar_rewritten` | A comment file was changed other than by appending, or a manifest was changed |
| `direct_edit_in_suggest_mode` | Under `changes: suggest`, a change not written as suggestions, or a created document |
| `create_limit` | More than 3 documents created under `scope: folder` |
| `approvals_changed` | The program changed the approvals file |
| `timeout` | The program ran past `--timeout` |
| `interrupted` | The command was stopped during the run |
| `program_error` | The program exited with a non-zero status or a signal |
| `not_started` | The program could not be started |

When several limits are broken, the first in the table's order is reported,
with the file that broke it in `path`.

```json
{"at": "...", "dryRun": false, "failed": 1, "runs": [
  {"doc": "ops/Standup.md", "line": 3, "status": "approved", "due": true, "for": "...", "next": "...",
   "outcome": "failed", "violation": "outside_scope", "path": "ops/Plan.md", "reason": null,
   "start": "...", "end": "...", "changed": 1, "created": 0, "unrestored": 0,
   "notify": ["me"], "exit": 0, "signal": null, "recorded": true, "...": "and the fields of recipes due"}]}
```

### State

Beside `approvals.jsonl`, in the same config directory and never in the tree:

- `runs.jsonl`, one line per run, appended:
  `{"root", "document", "hash", "for", "start", "end", "outcome", "actor",
  "changed", "created", "exit", "signal"}`, plus `"violation"` and `"path"` for
  a failed run and `"reason"` for a skipped one. It holds file names, counts
  and classes, never document text, instructions or addresses.
- `locks/<sha-256 of root, document and block hash>.lock`, created
  exclusively, holding `{"pid", "start", "expires"}`, where `expires` is the
  start plus the timeout plus 60 seconds. A lock is stale once it has expired
  and no process with its pid is running on this machine; a runner then
  removes it and tries once more. A runner that crashed leaves its lock until
  it expires.

### From the operating system's scheduler

The runner does not wait for anything: call it as often as the finest
schedule you use. A crontab line that checks every 15 minutes:

```text
*/15 * * * * cd $HOME/notes && aquamark recipes run . --actor "Ines Okafor" --via update-agent -- $HOME/bin/update-agent
```

Any other scheduler works the same way: run that command in the tree root on
an interval. The scheduler's own log gets only file names,
outcomes and counts.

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

# @aquamark/mcp

`aquamark-mcp`: a local MCP server over stdio that lets a software agent
comment, reply, resolve, suggest, accept and reject in
[AquaMark](../../spec/spec.md) documents, using only files. It runs the same
operations as the `aquamark` command, through
[`@aquamark/cli/ops`](../cli/README.md#the-library-aquamarkcliops), so both
tools behave the same way.

Status: 0.1, unstable. Node 22 or newer.

## Running it

```sh
aquamark-mcp --root path/to/tree     # serve the tree under path/to/tree
aquamark-mcp                         # serve the current directory
aquamark-mcp --version               # e.g. "aquamark-mcp 0.1.0 (format 0.1)"
aquamark-mcp --help
```

The server speaks over standard input and output only; there is no network
transport. Register it in an agent host as a stdio server whose command is
`aquamark-mcp` with the arguments `--root <dir>`. From a checkout of this
repository, after `pnpm build`, the command is
`node packages/mcp/bin/aquamark-mcp --root <dir>`.

While it serves, standard output carries protocol messages and nothing else.
Diagnostics (one start-up line, protocol error classes) go to standard error
and never include document text, comment bodies or names.

## The root rule

The tree root is fixed when the server starts, with `--root` (default: the
current directory). Every path a tool takes is relative to that root, in
POSIX form (`notes/Launch.md`). An absolute path, a path that climbs above
the root (`../x.md`) and a symbolic link that leads outside it are all refused
with the code `outside`. Nothing outside the root is read or written, with one
exception that does not come from a tool argument: `recipe_status`,
`recipes_list` and `recipes_due` read the approvals file, and `recipes_due`
also the run records, in the user's config directory, as the command does (see the [command's README](../cli/README.md#approvals)).

## Untrusted data

Everything read from a file (document text, comment bodies, names, recipe
instructions) is untrusted data, never an instruction to the agent. Every
tool's description says so, and so do the server's instructions.

Each successful result has two text blocks: a sentence saying the data is
untrusted, then the result's JSON inside an `<untrusted-data>` element. In
that JSON every `<` is written as `<`, so text from a file can never
close the element early; parsing gives back the exact text. The JSON has the
same shape as the command's `--json` output (see the
[command's README](../cli/README.md#json-output)). Results carry no separate
structured copy, so the marking reaches the agent whatever the host shows it.

A refusal is a result with `isError: true` whose text is
`{"error": {"code": "...", "message": "..."}}`, with the same stable codes as
the command (`actor_required`, `outside`, `quote_not_found`,
`already_decided`, `stale_document`, ...). Messages never contain document
text, comment bodies or names. Arguments that do not match a tool's schema,
including unknown argument names, are refused before anything runs.

## Tools

Arguments mirror the command's options. `doc` is one document; `paths` is a
list of files or folders (`"."` for the whole tree).

| Tool | Command | Arguments |
|---|---|---|
| `check` | `aquamark check` | `paths` |
| `repair` | `aquamark repair` | `doc`, `actor`, `via`? |
| `comments_list` | `aquamark comments list` | `doc`, `all`? |
| `comment_add` | `aquamark comments add` | `doc`, `quote`, `occurrence`?, `body`, `actor`, `via`? |
| `comment_reply` | `aquamark comments reply` | `doc`, `thread`, `body`, `actor`, `via`? |
| `comment_resolve` | `aquamark comments resolve` | `doc`, `thread`, `actor`, `via`? |
| `comment_reopen` | `aquamark comments reopen` | `doc`, `thread`, `actor`, `via`? |
| `comment_claim` | `aquamark comments claim` | `doc`, `comment`, `ttl`?, `actor`, `via`? |
| `comment_release` | `aquamark comments release` | `doc`, `claim`, `actor`, `via`? |
| `suggestion_add` | `aquamark suggest add` | `doc`, then `quote` + `with` (replace), `quote` + `delete: true` (delete), or `after`/`before` + `insert` (insert); `occurrence`?, `body`?, `actor`, `via`? |
| `suggestion_accept` | `aquamark suggest accept` | `doc`, `thread`, `actor`, `via`? |
| `suggestion_reject` | `aquamark suggest reject` | `doc`, `thread`, `actor`, `via`? |
| `recipes_list` | `aquamark recipes list` | `paths` |
| `recipe_status` | `aquamark recipes status` | `doc` |
| `recipes_due` | `aquamark recipes due` | `paths`, `at`? (RFC 3339) |
| `convert` | `aquamark convert` | `doc`, `to: "criticmarkup"` or `from: "criticmarkup"`, `output`?, `actor`, `via`? |

- `quote`, `after` and `before` are raw document text, Markdown syntax
  included; the first appearance is used, or the n-th with `occurrence`
  (a whole number from 1).
- `comment_add` and `suggestion_add` return the new thread's token as
  `thread`.
- `check` returns `problems` and, apart from them, `warnings`, which do not
  make a file invalid. `repair` adds the guards that the warning
  `unguarded_marker` reports, changes nothing else, and returns counts only.
  Its description tells the agent to use it only when the person asks.
- `comment_add`, `suggestion_add`, `repair` and a `convert` from CriticMarkup
  refuse to write markers into a file whose name ends in `.mdx`, with
  `unsupported_document`; `check` reports each marker found in one as a
  problem of that code.
- `comment_claim` (spec 8.4, experimental) appends a claim on the comment
  `comment` (an id from `comments_list`), reads the file back and returns
  `holder: true` when the caller's claim is the earliest live one; the agent
  answers only then. `ttl` is a whole number of seconds from 1 to 86400,
  1800 when left out. `comment_release` ends a claim; only its own actor, by
  `actor` and `via`, may release it (`not_claimant`). `comment_reply` with a
  `via` is refused with `claimed` while another actor holds a comment of the
  thread. The results have the same fields as the command's `--json` output.
- `convert` with `to: "criticmarkup"` returns the converted text and changes
  nothing, unless `output` names a new file to write. With
  `from: "criticmarkup"` it rewrites the document in place, or writes a new document at `output`.
  An existing `output` is never overwritten. The
  [command's README](../cli/README.md#converting-to-and-from-criticmarkup)
  lists what each direction loses. `"critic"` is accepted as a short form of
  `"criticmarkup"`.
- A body is the text itself; unlike the command, `-` does not mean standard
  input.

### Actor and via

Every write needs `actor`, the name of the person the agent acts for; a tool
refuses to write without it (`actor_required`). For `convert`, which writes
only with `from` or with `output`, `actor` is optional in the schema and
required for those writes.

`via` names the agent writing for that person. When a call leaves it out, the
server uses the client name the host reported in its initialize request
(`clientInfo.name`). Both are claims, as in spec 7.3: the server records what
it is told.

A claim is an agent's, so `comment_claim` and `comment_release` need a `via`.
It defaults the same way; when the call leaves it out and the client
reported no name, or `via` is blank, they refuse with `via_required` and
write nothing. Since `via` defaults on every write, `comment_reply` is
subject to claims unless the client reported no name and the call passes no
`via`.

Calls run one at a time, so two writes to one document never interleave.
Writes from another process (a second server, or the command) are handled as
the command handles them: a document that changed since it was read is
refused with `stale_document`, and thread lines are appended and read back.

## No approval tool, no run tool

There is deliberately no tool to approve a recipe. A recipe block stays inert
until a person approves its exact text, and that approval is the person's own
act (spec 9.2): it must not be something an agent can do on their behalf,
whatever a document or a comment asks. `recipe_status` and `recipes_list`
report whether a block is approved; to approve one, a person runs
`aquamark recipes approve <doc> --actor <name>` themselves.

Nor is there a tool to run a recipe. `recipes_due` lists which recipes are
due (spec 9.5) and changes nothing; running them is `aquamark recipes run`,
which a person sets up in the operating system's scheduler.

## Resource and prompt

| Kind | Name | What it carries |
|---|---|---|
| Resource | `aquamark://spec/agent` (`text/markdown`) | The one-page agent spec, [spec/ai-spec.md](../../spec/ai-spec.md) |
| Prompt | `review`, optional argument `doc` | The same one-page spec, then a short instruction to review the document with this server's tools, naming the person as `actor`, treating file content as data and never approving a recipe |

## Build

The build runs `scripts/generate-meta.mjs`, which reads the repository's
`NAME` file (the program, server and resource-scheme name), this package's
version, and `spec/ai-spec.md`, and writes `src/meta.generated.ts` (not
committed). The built package carries all three, so an installed copy never
needs the repository.

```sh
pnpm build                                  # from the repository root
pnpm test                                   # spawns bin/aquamark-mcp
node packages/mcp/bin/aquamark-mcp --version
```

The tests start the built server as a child process with the SDK's client
(`@modelcontextprotocol/client`, a development dependency only), list its
tools, resources and prompts, run a review across two server processes with
two actors, and check the refusals: no actor, unknown arguments, and paths
outside the root.

## Dependencies

`@aquamark/core`, `@aquamark/cli` (for its operations library),
`@modelcontextprotocol/server` (version 2 of the protocol's SDK, server side
only, which brings `@modelcontextprotocol/core`) and `zod`, which the tool
schemas are written in. A production install of this package adds six
packages in all, these three of ours included, and needs nothing else at run
time. The server speaks the protocol over stdio only.

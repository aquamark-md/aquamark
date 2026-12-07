# AquaMark conformance suite

This folder holds the conformance cases for AquaMark 0.1 and a runner that
tests any implementation, in any language, through a command.

## Layout

```text
conformance/
  run.mjs                         the runner
  cases/<area>/<case-name>/
    input.json                    what the implementation is given
    expected.json                 what it must answer
  reports/                        reports published by implementations
```

A case is one folder. Its name is a short slug of what it tests; the same
words, unabridged, are in `input.json` under `name`.

## The protocol

An implementation provides a command. For each case, the runner starts the
command, writes the case's `input.json` to its standard input, closes it, and
reads one JSON value from its standard output.

- The answer passes when it equals `expected.json` as JSON: object key order
  does not matter; array order, strings and numbers must match exactly.
- An answer of `{"unsupported": true}` means the implementation does not
  support that operation. It is reported apart from failures. A conformance
  claim at a level requires every case of that level to pass, so an
  unsupported case counts against a claim (`--strict`).
- An answer of `{"error": "<class>"}` reports an error. It passes only if the
  case expects that error.
- Anything else on standard output, a timeout, or no output, is a failure.
  Standard error is ignored and never shown.

In batch mode (`--batch`) the runner starts the command once per area and
writes every case's input as one line of JSON Lines; the command answers with
one line per case, in the same order.

Every input has `area`, `op` and `name`. `name` is for people; an
implementation ignores it, and ignores any other key it does not need.

Offsets are UTF-16 code unit indexes, as JavaScript strings use. Cases whose
texts are not plain ASCII never compare offsets.

## Areas and operations

An area may describe further operations in a `README.md` inside its own
folder under `cases/`.

### `markers` (spec 4)

Input: `op: "markers"`, `text`, `offsets` (boolean), `query` (a list of tokens).

Answer:

| Key | Value |
|---|---|
| `segments` | Paired markers in order of their open marker: `token`, `kind` (`c`, `s+`, `s-`), `inner`, and when `offsets` is true `start`, `end`, `inner_start`, `inner_end` |
| `orphans` | Unpaired markers by position: `token`, `marker` (its text), and when `offsets` is true `start`, `end` |
| `tokens` | Tokens with at least one pair, in order of first appearance |
| `stripped` | The result of `strip` |
| `shape` | For each queried token: `{kind, deleted, inserted}` or null |
| `accept`, `reject`, `remove` | For each queried token: the new text, or null when the operation changes nothing |

A marker's guard (spec 4.6) is part of the marker: `start` and an orphan's
`marker` include it, and `inner` never does.

### `placement` (spec 5)

Input: `op` is `anchor` (comment anchors, rules 1 to 4 and 9 to 11) or `suggestion`
(suggestion spans, rule 5); `doc`; `select`, a piece of text whose first
occurrence in `doc` is the selection; `point`, when true the selection is the
point at the start of `select`.

Answer: `{"text": "..."}`, the text the adjusted range covers; or, for an
`anchor` point, `{"offset": n}`, the adjusted point.

`op: "write-comment"` and `op: "write-suggestion"` write markers with the
token `token` (rules 1 to 11): the selection is as above, and a suggestion
replaces it with `with` (an empty `with` is a deletion; a point with text is
an insertion). Answer: `{"text": "..."}`, the whole new document, guards
included; or `{"error": "<reason>"}` for a refusal: a reason of spec 5,
such as `inside_code_block`, `inside_front_matter` or `table_structure`.

`op: "guards"`, `doc` (rules 7 and 8). Answer: `unguarded`, the 1-based line
of each marker that needs a guard and has none, in document order;
`repaired`, the document with a guard added before each of them and nothing
else changed; and `added`, how many guards that is.

### `links` (spec 10)

`op: "sections"`, `markdown`. Answer: `{"sections": [[kind, line, fragment], ...]}`
where `kind` is `heading` or `code` and `line` is 1-based.

`op: "resolve"`, `markdown` holding one link, `tree` (folders and documents
by id, some with `content`), `source` (the linking document's id and folder),
and `host`: when it is `"tree"`, host id links resolve against the tree's ids;
when absent, there is no host.

A tree may also hold `files`: files that are not Markdown documents, each with
an `id`, a `name` and a `folder` and never with `content`. A relative link
resolves to one by name (spec 10.2). When `files` is absent, the tree has
none.

Answer: `kind` (`path`, `wiki`, `same_doc`, `id`, `external`, `unsupported`),
`key`, `target`, and `result`, one of:

| Result | Meaning |
|---|---|
| `{"file_id", "fragment"}` | Resolved; `fragment` is the slug, or null for the top. For a file that is not a Markdown document, the fragment percent-decoded and unchecked |
| `{"file_id", "fragment": null, "section": "unknown"}` | The document exists; the fragment does not |
| `{"status": "broken"}`, `{"status": "ambiguous"}`, `{"status": "outside"}` | As spec 10.2 |
| `{"status": "needs_host"}` | A host id link with no host |
| `{"same_doc": "fragment"}` | A same-document link |
| `{"external": true}` | An `http` or `https` link |
| `{"unsupported": "html_anchor" \| "reference_link" \| "scheme"}` | Unsupported in 0.1 |

### `recipe-blocks` (spec 9.1, 9.4)

`op: "strip"`, `markdown`. Answer: `{"output": text, "removed": n}`: every
recipe block removed for print and export, each becoming one blank line.

### `recipe-schedules` (spec 9.1)

`op: "parse"`, `markdown` holding a recipe block. Answer:
`{"ok": true, "times", "scope", "changes", "notify"}` or `{"ok": false, "reason"}`.
The cases on `timezone` use names whose standing is the same in every
release of the time zone database since 2020b.

### `recipe-due` (spec 9.5)

`op: "due"`, `recipe` (a document holding a recipe block), `approved`,
`last_run` (or null) and `now`. Answer: `{"due", "for", "next"}`: whether a
scheduled time lies after the last run (or the approval) and at or before now,
the latest such time or null, and the next scheduled time. See
`cases/recipe-due/README.md`.

### `markdown-extensions` (spec 11)

`op: "extensions"`, `markdown`, `want` (a list of `alerts` and `footnotes`).
Answer: the keys asked for. `alerts` has one entry per block quote, nested
quotes included, in document order: `note`, `tip`, `important`, `warning`,
`caution` or null. `footnotes` is `{order, undefined, unused}`.

`op: "table-tasks"`, `markdown` holding one table. Answer: `{"cells": rows}`,
each cell `true`, `false` or null, header row included.

### `math-delimiters` (spec 11)

`op: "math"`, `markdown`. Answer: `{"spans": [{"kind": "inline" | "display", "tex"}]}`.

### `chart-policy` (spec 11, 12.5)

`op: "chart"`, `source`, the text of a `vega-lite` fence. Answer:
`{"ok": true}` or `{"ok": false, "violation", "line"?, "column"?}`. The caps
and the messages a reader may show are in `cases/chart-policy/messages.json`.

### `table-breaks` (spec 11)

`op: "mend"`, `before`, `replaced`, `agent`, `after`: an agent replaced
`replaced` with `agent` in a document that read `before + replaced + after`.
Answer: `{"text": the mended document, "tables": n}`. `tags` notes what a case
is about and is not part of the answer.

## Running it

```sh
node conformance/run.mjs --impl "<command>" --report conformance/reports/<name>
```

See the comment at the top of `run.mjs` for every option. The runner exits
with status 1 on any failure, and also when a case listed as an expected
failure passes, so the list stays honest.

### Expected failures

An implementation may list cases it knows it fails, each with a one-line
reason, in a JSON object passed with `--xfail`:

```json
{ "placement/some-case": "Why this case cannot pass." }
```

Expected failures are reported, never hidden.

## Claiming a level

Spec 13 defines four levels. A tool claims a level by passing that level's
cases with `--strict` and publishing the report, for example by adding it to
`IMPLEMENTATIONS.md`.

| Level | Areas |
|---|---|
| Reader | `markers`, `threads` (fold), `sidecar` (lookup) |
| Writer | Reader, plus `placement`, `threads` (append, merge) |
| Reviewer | Writer, plus end-to-end review cases |
| Runner | Reviewer, plus `recipe-blocks`, `recipe-schedules`, `recipe-runs`, `recipe-due` |

`links`, `markdown-extensions`, `math-delimiters`, `chart-policy` and
`table-breaks` test the link rules and rendering profile, which every level
may use.

## Adding a case

Add a folder with `input.json` and `expected.json`. Expectations follow the
spec; where the spec is silent, they record existing behaviour. Never change
an expectation to make an implementation pass: list the case as an expected
failure instead, or propose a spec change.

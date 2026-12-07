# `threads` (spec 7, 8)

Cases for `comments.jsonl`: folding, line rules, anchoring, conflict-copy
merging, claims and appending. Every input has `area: "threads"`, `op` and
`name`. Answers never contain the text of a malformed line.

Characters in the bounds of spec 7.5 (`body` 4,000, `quote` 1,000, `heading`
512) are counted as Unicode code points, not UTF-16 code units or bytes.

## `fold`

Input: `jsonl`, the whole text of a `comments.jsonl`.

Answer:

```json
{"threads": [...], "skipped": 0, "unknown": 0}
```

- `threads`: one entry per thread token, in the order of the thread's first
  line of a known kind. Each is
  `{token, status, decision, anchor, detached, comments, claims}`:
  - `status`: `open` or `resolved` (the last `resolve` or `reopen` line wins).
  - `decision`: null, or `{kind, shape, ts, actor}` from the first `accept`
    or `reject` line.
  - `anchor`: null, or `{id, quote, heading, shape}` from the last `anchor` line.
  - `detached`: null, or `{id, quote, heading}` from the last `detached` line,
    plus `heading_level`, `heading_occurrence` and `heading_ancestors` when
    that line has them.
  - `comments`: `{id, actor, ts, body, edited_ts}` per `comment` line still
    present, in file order. `body` is the last applied edit's body; `edited_ts`
    is that edit's `ts`, or null.
  - `claims`: `{id, of, ttl_s, ts, actor}` per `claim` line, in file order.
  - `actor` is always `{name}` plus `via` and `id` when present; other actor
    keys are not reported.
- `skipped`: physical lines skipped as malformed, including blank lines and
  lines that reuse an id an earlier well-formed line already has.
- `unknown`: well-formed lines whose kind is not in spec 7.2 or 8.4.

The reader's rules for a well-formed line:

- It is a JSON object with string `id`, `thread`, `kind` and `ts`, and an
  object `actor` whose `name` is a string. `via` and `id`, when present, are
  strings. A missing final newline does not matter; a line ending in `\r` is
  read as JSON with trailing white space.
- A line of a known kind has that kind's keys of spec 7.2 with the right
  types: strings for `body`, `of`, `quote` and `heading`; `shape` one of
  `comment`, `point`, `insert`, `delete`, `replace` for `anchor` and one of
  `insert`, `delete`, `replace` for `accept` and `reject`; for `detached`,
  `heading_level` and `heading_occurrence` numbers and `heading_ancestors` an
  array of strings, when present; for `claim`, `of` a string and `ttl_s` a
  number; for `release`, `of` a string.
- `body`, `quote`, `heading` and each of `heading_ancestors` are within the
  bounds of 7.5.
- A reader does not refuse a line for the format of its `id`, `thread` or
  `ts`; that is the Writer's check (`validate`).

Folding: an `edit` or `delete` applies only when `of` names an earlier
`comment` line of the same thread that has not been deleted. Anything else is
ignored. Edits and deletes apply whoever wrote them: names are claims.

## `validate`

Input: `line`, one line as a JSON object. Answer: `{"issues": [...]}`, each
`{key, problem}`, sorted by `key` then `problem` (by code unit). An empty list
means a Writer may append the line. At most one issue per key.

| Problem | Meaning |
|---|---|
| `missing` | A required key is absent |
| `bad_type` | The key has the wrong JSON type |
| `bad_format` | The value breaks a rule below |
| `too_long` | Over a bound of spec 7.5 |

Rules: `id` is at least 10 characters of `[A-Za-z0-9_-]`; `thread` is a marker
token, `[A-Za-z0-9_-]{6,32}`; `kind` is not empty; `ts` is
`YYYY-MM-DDTHH:MM:SS`, optional fractional seconds, then an upper-case `Z`,
naming a real date and a time with an hour of 00 to 23; `actor.name` is a
non-empty string (actor keys are reported as `actor.name`, `actor.via`,
`actor.id`); `heading_level` is a whole number from 1 to 6;
`heading_occurrence` a whole number of 0 or more; `ttl_s` a whole number from
1 to 86400. A `claim` needs `of` and `ttl_s`, a `release` needs `of`. Unknown
keys and unknown kinds are allowed.

## `anchored`

Input: `doc`, a document; `token`. Answer: `{"anchored": true | false}`: true
when the token has a marker pair in the document (spec 4.2, 7.2).

## `merge`

Input: `a`, `b`, two conflict copies of `comments.jsonl`. Answer:
`{"text": merged}` (spec 8.3):

- A line takes part in the ordering when it is a JSON object with a string
  `id` and a `ts` of the form `validate` accepts. Those lines are united by
  `id`; when both copies hold an id, the line from `a` is kept. They are
  ordered by the instant `ts` names (so `09:00:00Z` comes before
  `09:00:00.5Z`), and lines naming the same instant by `id`, comparing code
  units.
- Every other line that is not blank follows, `a`'s in file order then `b`'s,
  each distinct text kept once.
- Lines are kept byte for byte, each followed by `\n`. Blank lines are dropped.

## `claims`

Input: `jsonl`, `thread`, `comment` (a comment id), `actor`, `now` (RFC 3339
UTC). Instead of `jsonl`, an input may give `copies`, two conflict copies of
the file: the file is then their merge under spec 8.3 (see `merge`).

Answer: `{"may_answer": bool, "active_claim": id | null, "until": time | null}`
(spec 8.4).

- Only `claim` lines of the thread `thread` whose `of` is `comment` count.
  A claim whose `ttl_s` is not a whole number from 1 to 86400, or whose `ts`
  is not a valid time, is never live.
- A claim's end is the earliest of: its `ts` plus `ttl_s` seconds; the `ts` of
  a `release` line in the same thread whose `of` is the claim's `id` and whose
  actor is the claim's actor; and the `ts` of a comment of the thread (as
  `fold` reports them, so not a deleted one) whose actor is the claim's actor
  and which comes after the claim by `ts`, then `id`. Lines whose `ts` is not
  a valid time end nothing.
- A claim is live at `now` when its `ts` is at or before `now` and its end is
  after `now`. A claim dated after `now` is not live.
- `active_claim` is the holder: among the live claims, the one with the
  earliest `ts`, ties broken by `id` comparing code units. Times compare by
  the instant they name. Null when no claim is live.
- `until` is when the holder's claim ends, written as
  `YYYY-MM-DDTHH:MM:SS` then, if the instant has a fraction of a second, a
  `.` and its digits without trailing zeros, then `Z`. Null when there is no
  holder.
- `may_answer` is true when `actor` has no `via` (a person is never held
  back), when there is no holder, or when the holder's actor is `actor`. Two
  actors are the same when their `name` and `via` are equal (an absent `via`
  equals only an absent `via`); `id` is not compared.

## `append`

Input: `existing`, the file's text, or null when it does not exist;
`existing_bytes`, optional; `store`; `others`, optional; `line`, the exact text
of the line to append, without its newline. Simulates spec 8.1 and 8.2.

- `store` is `reliable`; `drops_first`, whose first append is silently lost;
  or `drops_all`, which loses every append.
- `others`: lines another writer appends right after this writer's first
  append, whether or not that append was lost.
- `existing_bytes`: the file holds `existing` followed by filler lines up to
  this size in bytes. The filler is opaque; only its size matters.

The Writer validates the line, refuses a line whose `id` another line in the
file already has, checks that the file plus the line (and a `\n` first when the
file does not end in one) stays within 2 MiB (2,097,152 bytes), appends, reads
back, and appends once more if its line is missing. A line already in the file
with the same bytes counts as appended, with no attempt.

Answer: `{"ok": true, "attempts", "bytes", "text"}` or
`{"ok": false, "error", "attempts", "bytes", "text"}`, where `attempts` is the
number of appends made, `bytes` the final file size, `text` the final file
text (null if the file does not exist), and `error` is `invalid_line`,
`file_too_large` or `not_confirmed`. `text` is left out when the input has
`existing_bytes`.

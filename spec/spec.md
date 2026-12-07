# AquaMark 0.1

AquaMark is an open format for review and automation in plain Markdown. It lets several people and several AI agents comment on a document, suggest changes to it, resolve those threads, and declare scheduled updates, using only files: no server and no database.

**Status: 0.1, unstable.** Syntax may change in any 0.x minor version.

The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.

## 1. Design goals

1. **A document stays valid Markdown.** Every AquaMark construct is an HTML comment, a fenced code block or an ordinary link.
2. **Invisible where unsupported.** A renderer that knows nothing of AquaMark shows the document's text and nothing else.
3. **Byte-clean.** A tool changes only the bytes its operation requires. It never reformats, re-wraps or re-serializes what it did not write.
4. **Files hold claims, not proof.** Anyone who can write a file can write any name into it. A host MAY verify claims by its own means; this format does not.
5. **Several writers at once.** Every rule assumes another person or agent may be writing the same files.

## 2. Terms

- **Document:** one UTF-8 Markdown file.
- **Tree:** a root folder and everything under it. Nothing resolves outside the tree.
- **Sidecar:** the folder that holds a document's AquaMark files (section 6).
- **Tool:** any program that reads or writes these files.
- **Host:** a tool that also offers accounts, permissions or storage of its own.
- **Actor:** the person a line is attributed to, and the agent that wrote it for them, if any.
- **Token:** the identifier that ties a marker pair to its thread.

## 3. Base syntax

A document is CommonMark with the GitHub Flavored Markdown extensions: tables, task lists, strikethrough and autolinks. Section 11 lists what else a reader may draw.

The format applies to Markdown documents only. A file whose name ends in `.mdx`, in any letter case, is not one: its syntax, MDX, does not accept HTML comments, so a marker would break it. A Writer MUST NOT write a marker or a guard into such a file, and refuses with `unsupported_document`. A tool MAY still read such a file, and a tool that checks documents SHOULD report every marker it finds in one as an error.

The syntax namespace is `mica`, after the first implementation. It appears in markers, in the sidecar folder's name, in the recipe fence and in one link scheme. It is part of the format and is spelled exactly as shown.

## 4. Markers

### 4.1 Grammar

A marker is an HTML comment of exactly this form, with no spaces:

```text
<!--mica:c:TOKEN-->  ...  <!--/mica:c:TOKEN-->     a comment anchor
<!--mica:s+:TOKEN--> ...  <!--/mica:s:TOKEN-->     a suggested insertion
<!--mica:s-:TOKEN--> ...  <!--/mica:s:TOKEN-->     a suggested deletion
```

- `TOKEN` matches `[A-Za-z0-9_-]{6,32}`. A tool minting one MUST use at least 10 characters chosen at random.
- Both suggestion kinds close with the plain `s` spelling.
- Any other HTML comment is not a marker and is left alone.

### 4.2 Pairing

- Markers pair by a stack per family (`c` or `s`) and token: a close marker pairs with the nearest unpaired open marker of the same family and token.
- A marker with no partner is an **orphan**. A reader MUST leave an orphan in the text, except through `strip` and `remove` (4.4), and SHOULD show it, so a person can remove it.
- An open marker spelled `s` with no sign is an orphan. A `c` open never pairs with an `s` close.
- A close marker counts only if the document holds an open marker with the same token, of any spelling. Otherwise it is plain text: not a marker, not an orphan, and no operation removes it.

### 4.3 Shapes

| Shape | Markers |
|---|---|
| Comment | One `c` pair around the text it is about |
| Point comment | A `c` pair with nothing between |
| Insertion | One `s+` pair around the proposed text |
| Deletion | One `s-` pair around the text to remove |
| Replacement | An `s-` pair immediately followed by an `s+` pair with the same token |

One token is one thread. The text between markers is real document text.

### 4.4 Operations

Every Reader implements these as pure functions of the document text:

| Operation | Result |
|---|---|
| `strip` | Every marker removed, orphans included; all text between markers kept |
| `shape(token)` | `insert`, `delete` or `replace` with the texts, or none for a comment |
| `accept(token)` | Insertion: markers removed, text kept. Deletion: markers and text removed. Replacement: both. |
| `reject(token)` | The reverse of accept |
| `remove(token)` | That token's markers removed, its orphans included; text kept |

`accept` and `reject` do nothing for a comment anchor. Every operation that removes a marker removes its guard (4.6) with it.

### 4.5 What an unaware renderer shows

HTML comments vanish, so a comment is invisible, a pending insertion shows its new text, a pending deletion still shows the old text, and a pending replacement shows the old text followed by the new. Tools SHOULD tell people this where it matters, for example before publishing.

### 4.6 Guards

Under the base syntax, a line whose content starts with an HTML comment is an HTML block. A renderer that does not know this format would show such a line's Markdown unformatted and split its paragraph in two. A guard prevents that.

- A **guard** is the seven characters `&#8288;` written immediately before a marker. It is the character reference for U+2060 WORD JOINER, which renders as nothing, so the line starts with text and renders as usual.
- A Reader MUST treat a guard as part of the marker that follows it, whether it is written as the entity `&#8288;` or as the raw character U+2060. `strip`, `accept`, `reject` and `remove` take a marker's guard with the marker, and an orphan's text includes its guard.
- A guard is never part of a comment's anchored text or of a suggestion's old or new text.
- A marker has at most one guard: the one immediately before it. A guard that does not stand immediately before a marker is document text.
- A marker without a guard is still valid. Section 5, rule 7, says when a Writer writes one.

## 5. Where a marker may go

A Writer MUST place markers so the document renders the same without them:

1. Never inside the structure of a table (its pipes and delimiter row). Inside one cell is fine. A comment range that starts in a table stays within one cell's content, trimmed of white space: the cell it starts in, or the next cell if it starts on a pipe. A range that starts before a table and ends inside it ends before the table instead, with trailing white space trimmed.
2. Never inside an inline code span. A range that would cut one grows to cover the whole span.
3. A fenced code block may be wrapped whole. A marker is never written inside its content: a comment range there is left as it is, and a Writer refuses it with `inside_code_block`. A `math` fence is display math and follows rule 4. Every other fence follows this rule whatever its info string, known or not: a fence the rendering profile (section 11) does not draw, such as one whose info string is `base`, is shown as code, and its content is never changed.
4. An end that falls inside inline math moves to the edge of the span. In display math and a `math` fence, each end that falls anywhere in the block, delimiters included, moves to the edge of the whole content: the start to just past the opening `$$` (for a fence, the start of its first content line), the end to the end of the last content line (or to the closing `$$`, if content shares its line).
5. **A suggestion never cuts a token.** If an edit would split a link, image, wiki link, autolink, URL, inline code span, HTML comment or tag (rule 10), the suggestion replaces the whole token: one `s-` around the old token, one `s+` around the new, one thread.
6. Suggestions do not nest. A Writer MUST refuse an edit that would put a suggestion inside another person's suggestion.
7. **A marker that begins a line's content has a guard.** A marker begins a line's content when only spaces or tabs, block-quote markers and a list marker stand before it on its line. A Writer MUST write a guard (4.6), as the entity `&#8288;`, immediately before such a marker when document text follows it on that line. Other markers and their guards are not document text. A marker alone on its line, or followed on it only by other markers and white space, gets no guard. Neither does a marker that does not begin a line's content, one in display math or a `math` fence, whose text is shown literally, or one in front matter (rule 9). Nor does a marker on a line that, markers and guards aside, holds a single tag (rule 10), whole on that line, after nothing but spaces or tabs and block-quote markers, when the line before it is blank, holds only block-quote markers, or does not exist: the base syntax reads that line as raw HTML with or without the marker, and a guard would turn it into a paragraph. A Writer never moves a marker away from the start of a line to avoid a guard: a comment's markers stay where its range starts and ends after rules 1 to 4 and 9 to 11, and a suggestion's where its text does after rule 11.
8. **A Writer guards only its own markers.** A Writer adds or removes a guard only for a marker it is writing or removing. It never adds, moves or removes the guard of any other marker to tidy a document. A tool MAY add every missing guard to a document when a person asks for exactly that, and then changes nothing else. A tool that checks documents SHOULD report a marker that needs a guard and has none as a warning, `unguarded_marker`, not as an error.
9. **Never in front matter.** A document has front matter when its first line, after a byte order mark if there is one, is exactly `---`, and a later line is exactly `---`. The front matter runs from the start of the document to the end of the first such later line, its closing line. A line `...` does not close it. A document whose first line is anything else, a blank line included, has no front matter, and a `---` line after the closing line is ordinary Markdown, such as a thematic break. Other tools read front matter as data, so a Writer never writes a marker or a guard in it, that is, anywhere from the start of the document to the end of the closing line, its line ending excepted.
   - The **body's start** is where the content of the first line after the closing line that holds more than white space begins: after its indentation, its block-quote markers, a list marker, and the `#` signs of a heading with the white space after them.
   - A comment range that starts in front matter and ends after the body's start starts at the body's start instead; the other rules then apply.
   - Any other placement that starts in front matter is refused with `inside_front_matter`: a point, a comment range that ends before or at the body's start, and every suggestion, since moving a suggestion would change other text than the one asked for.
   - Markers already in front matter are still markers (section 4), and a Reader reads them as usual. They need no guard (rule 7).
10. **Never inside a tag.** Some tools write components as tags in the Markdown, such as `<Callout type="tip" title="Note">` ... `</Callout>`. A **tag** is an open tag, a self-closing tag or a closing tag as the base syntax defines raw HTML, except that a tag name may also hold dots: `<`, a name that starts with an ASCII letter and holds ASCII letters, digits, hyphens and dots, any attributes, optional white space, an optional `/`, and `>`; or `</`, a name, optional white space, and `>`. A tag may run over several lines, but not across a blank line. An autolink, an HTML comment, a `<` that no tag name follows (as in `a < b`), and anything in a code span or a fenced code block are not tags.
   - A tag runs on inside its paragraph, as the base syntax reads one. In a block quote, each line after the tag's first is read after its block-quote markers, at any depth (`>>` and `> >` alike), so those markers are never part of the tag and the `>` of a quote marker never closes it. A lazy continuation line, one that continues the quote's paragraph with fewer block-quote markers, is read after the markers it has. A line with more block-quote markers than the paragraph's lines opens a nested block quote: it ends the paragraph, and the tag does not run onto it.
   - A Writer never places a marker inside a tag, that is, between its `<` and its closing `>`, attribute values included. A comment range that would cut a tag grows to cover the whole tag: a start inside it moves to just before its `<`, and an end inside it to just after its `>`, so the range still covers the selected text. A point inside a tag moves to just before its `<`.
   - A suggestion takes a whole tag as one token (rule 5).
   - A tag's **block** is the paragraph, heading or table cell its `<` stands in; in a block quote, the quote's paragraph, read as above. An **unclosed tag** is a `<` or `</` and a tag name whose text, read as above, is still the beginning of a tag when its block ends: its closing `>` is not found. The base syntax shows an unclosed tag as text, but a tool that reads components may take it for a tag, and a marker inside would break the component. A `<` whose text stops being the beginning of a tag before its block ends, as in `x <y, z`, is not an unclosed tag. Everything from just after its `<` to the end of its block, that end included, is a place no marker may go: a Writer refuses a comment or a suggestion with either end there, or a point there, with `inside_tag`. A marker just before its `<` is fine, and so is a range that holds the whole of it with both ends outside.
   - Text between an opening and a closing tag is ordinary document text and may be marked.
11. **Never before or inside a line's opening syntax.** A line's **opening syntax** is what stands before its content: its indentation, its block-quote markers, a list marker (a bullet, or a number followed by `.` or `)`) with the white space after it, a task box (`[ ]`, `[x]` or `[X]` right after a list marker) with the white space after it, and a heading's run of one to six `#` with the white space after it. A Writer reads it from the line alone, as rule 7 does. A marker that stood before or inside it would end the block the line opens, so a Writer never writes a marker or a guard anywhere from the start of a line that has opening syntax to the end of that syntax. A line **has content** when, after its opening syntax, it holds more than white space and is not one of the whole lines below.
   - A comment range whose start falls there starts instead at the end of the opening syntax, which is the first character of the line's content; on a line that has no content, at the first character of the content of the next line that has content, if there is one. A point there moves to the end of the opening syntax.
   - A comment range whose end falls there ends instead at the end of the content of the nearest line before it that has content. The end of a line's content leaves out its trailing white space.
   - A heading's closing sequence of `#`, a setext heading's underline, a thematic break and the opening and closing lines of a fenced code block are never wrapped in part: a marker stays outside each. A start that falls on one of these lines moves forward to the first character of the content of the next line that has content. An end or a point that falls on one moves back to the end of the content of the nearest line before it that has content (a point with no such line moves forward instead). A closing sequence is the end of its heading's line: a start, an end or a point after the heading's content, on the sequence or the white space before it, counts as falling on it, except that an end or a point moves back to the end of the heading's content. Rule 3 still applies: a marker that these moves bring into a fenced code block's content is refused.
   - When the end of a comment range then comes before its start, or a start or an end finds no line with content to move to, the range becomes a point at its original start, moved as a point is.
   - Rule 7 then decides the guard. A marker after block-quote markers, a list marker or indentation begins its line's content, and has a guard when text follows it. A marker after a heading's `#` run or a task box does not begin its line's content and has none: under the base syntax what follows them is inline text, where an HTML comment does not start an HTML block.
   - A suggestion keeps opening syntax that its old and new text share outside its markers, and suggests only the content. When its start falls on a line's opening syntax, and its old text and its new text both begin with the text from its start to where a comment range's start would move, its start moves there and that text leaves the new text. When its end falls on a line's opening syntax or right after it, or on a heading's closing sequence, and its old text and its new text both end with the text from where a comment range's end would move to its end, its end moves there and that text leaves the new text (for an end right after the syntax, from the end of the content of the nearest line before with content). Any other suggestion is written as given, even one whose markers then stand before a line's opening syntax, as when it changes a heading's level or a list marker, or adds or removes a whole block. Until such a suggestion is accepted or rejected, a renderer that does not know this format may show the line it starts on as other text. This is a known limitation of this version.

For example, a comment on the first words of a paragraph's second line is written:

```text
Orders close at noon on Friday.
&#8288;<!--mica:c:k3J9qzPl2Xa1-->Late orders<!--/mica:c:k3J9qzPl2Xa1--> ship on Monday.
```

A renderer that does not know this format shows one paragraph, "Orders close at noon on Friday. Late orders ship on Monday.", with nothing visible where the guard and markers are.

Under rule 11, a comment on a list item, `- Rolls with seeds`, selected from its `-`, and one on a heading, `# Launch week`, selected from its `#`, are written:

```text
- &#8288;<!--mica:c:k3J9qzPl2Xa1-->Rolls with seeds<!--/mica:c:k3J9qzPl2Xa1-->
# <!--mica:c:Vb7RwQe40mTz-->Launch week<!--/mica:c:Vb7RwQe40mTz-->
```

The list item keeps its marker and the heading its `#` run. The first comment has a guard, because its marker begins the line's content; the second has none, because a heading's text is inline text.

A Writer that cannot place a marker under these rules MUST refuse the operation and say why.

## 6. The sidecar

### 6.1 Layout

A document's sidecar is a folder beside it:

```text
<folder>/Notes.md
<folder>/.mica/<key>/manifest.json
<folder>/.mica/<key>/comments/comments.jsonl
<folder>/.mica/<key>/assets/...
```

- `<key>` is opaque and matches `[A-Za-z0-9._-]{1,128}`. A host MAY use its storage's id for the document; any other tool mints a random one.
- A tool MUST NOT delete or rewrite a file in a sidecar that it does not understand.

### 6.2 Manifest

```json
{"aquamark": "0.1", "key": "k3J9qzPl2Xa1", "document": "Notes.md"}
```

`document` is the file name of the document in the folder that contains `.mica`. It is never a path.

### 6.3 Finding a document's sidecar

1. In the document's folder, read each `.mica/*/manifest.json`. If exactly one names the document, that is its sidecar.
2. If none does, look for a sidecar whose `comments.jsonl` holds a thread token that also appears in a marker in the document. If exactly one does, that is its sidecar, and a Writer SHOULD repair its manifest.
3. If none is found, the document has no sidecar. A Writer creates one on first need.
4. If more than one qualifies, the result is `ambiguous_sidecar`. A tool MUST NOT write until a person chooses.

A tool that renames a document updates the manifest. A tool that moves a document to another folder moves its sidecar with it.

A host MAY require more before trusting a sidecar, such as a mark only the host can set. A sidecar a host does not trust is simply not shown by that host.

## 7. Threads

### 7.1 File format

`comments.jsonl` is UTF-8, one JSON object per line, each line newline-terminated, with no enclosing array. Lines are only ever appended.

Every line has:

| Key | Meaning |
|---|---|
| `id` | Unique in the file. At least 10 random characters from the token alphabet. |
| `thread` | The marker token this line belongs to |
| `kind` | See 7.2 |
| `ts` | RFC 3339 time in UTC, ending in `Z` |
| `actor` | See 7.3 |

### 7.2 Line kinds

| Kind | Extra keys | Effect when folded |
|---|---|---|
| `comment` | `body` | Adds a comment to the thread |
| `edit` | `of`, `body` | Replaces the body of the earlier line `of` |
| `delete` | `of` | Removes the earlier line `of` |
| `anchor` | `quote`, `heading`, `shape` | Records what the thread was attached to when created |
| `detached` | `quote`, `heading`, and optional `heading_level`, `heading_occurrence`, `heading_ancestors` | Records that the thread's marker left the document |
| `resolve` | none | Marks the thread resolved |
| `reopen` | none | Marks the thread open again |
| `accept` | `shape` | Records that the suggestion was accepted |
| `reject` | `shape` | Records that the suggestion was rejected |
| `claim` | `of`, `ttl_s` | Claims the comment `of` for an agent to answer (8.4, experimental) |
| `release` | `of` | Ends the claim line `of` (8.4, experimental) |

Folding reads the lines in file order:

- A thread's comments are its `comment` lines, with later `edit` and `delete` lines applied.
- A thread is **open** unless the last `resolve` or `reopen` line for it is `resolve`.
- A suggestion is **decided** once an `accept` or `reject` line exists for it.
- The last `anchor` and the last `detached` line per thread win.
- A thread is **anchored** when its token has a marker pair in the current document text. Position is never stored: finding a thread is a text search for its token.

### 7.3 Actor

```json
{"name": "Priya Raman", "via": "assistant-name", "id": "opaque"}
```

- `name` is the person the line is attributed to. Required.
- `via` is present when an agent wrote the line on that person's behalf, and names the agent.
- `id` is optional and opaque.

All three are claims (goal 4). A tool MUST NOT present them as verified unless it verified them itself.

### 7.4 Unknown content

A reader MUST ignore keys and line kinds it does not know, and a Writer MUST preserve them. A line that is not valid JSON is skipped, never fatal, and its text is never echoed into an error or a log.

### 7.5 Bounds

A body holds at most 4,000 characters, a `quote` 1,000, a `heading` 512. The file holds at most 2 MiB; a reader checks the size before reading it. Compaction is not defined: it would rewrite other people's words.

## 8. Several writers

1. **Append only.** A Writer adds lines at the end and never changes or reorders an existing line, byte for byte.
2. **Read back.** Where the storage has no atomic append, a Writer reads the file, appends, writes, then reads again. If its line is missing it appends once more; if that fails it reports failure and does not claim success.
3. **Conflict copies.** When a sync tool leaves two copies of `comments.jsonl`, they merge as the union of their lines by `id`, in `ts` order, with ties broken by `id`.
4. **Claims (experimental).** A claim lets agents agree which one of them answers a comment, so that a comment addressed to agents gets one answer, not several. The rules below decide one **holder** for each comment from what the file holds.
   - **The claim line** is `{"kind": "claim", "of": "<comment id>", "ttl_s": <seconds>}` with the keys of 7.1, in the thread of the comment it claims. `ttl_s` is a whole number from 1 to 86400. A Writer given no `ttl_s` writes 1800, and refuses any value outside that range. A reader treats a claim whose `ttl_s` is not a whole number from 1 to 86400, or whose `ts` is not a valid time, as if it were absent: it is never live.
   - **The release line** is `{"kind": "release", "of": "<claim id>"}`, in the claim's thread. It counts only when its actor is the claim's own actor; a reader ignores any other release.
   - **Same actor.** Two actors are the same when their `name`s are equal and their `via`s are equal, an absent `via` being equal only to an absent `via`. Strings compare exactly, with no change of case or spaces. `id` is not compared.
   - **Live.** A claim is live from its `ts` until the earliest of: its `ts` plus `ttl_s` seconds; the `ts` of a release of it; and the `ts` of a comment in the same thread by the claim's own actor that comes after the claim in the order of 8.3. "A comment" is one of the thread's comments as folding gives them (7.2), so a deleted comment does not count. A claim is live at a moment when its `ts` is at or before that moment and its end is after it. So a claim dated in the future is not live, and cannot hold, until its `ts` comes; a claim whose release is dated before it was never live.
   - **Holder.** Among the claims on one comment that are live at a moment, the holder is the earliest by `ts`, ties broken by `id`: the order of 8.3. When the holder's claim ends, the earliest claim still live holds. A comment with no live claim has no holder. Any actor's claim can hold.
   - **Who answers.** To answer a comment, an agent appends its claim, reads the file back (8.2), and answers only if its claim is then the holder; if not, it leaves the comment alone. An agent (an actor with `via`) SHOULD NOT answer a comment that has a holder other than itself. Its answer, a comment in the thread, ends its claim; an agent that will not answer SHOULD release its claim.
   - **Best effort.** The file decides the holder only as far as every writer sees every line. On storage that syncs between machines, two agents can each read a copy without the other's claim, each find itself the holder, and both answer. Once the copies merge (8.3), the rules above give one holder again.
   - **Limits.** A claim never blocks a person: an actor without `via` may answer whatever claims exist. A claim grants nothing else: it locks nothing and gives no right to edit, resolve, accept or reject.
5. **One document edit at a time.** A Writer re-reads the document immediately before writing it and refuses if the text it planned against has changed.

## 9. Recipes

A recipe is a block that declares what should be updated in a document, and when. This format defines the declaration and the rules for running it. It runs nothing itself.

### 9.1 The block

The first top-level fenced code block whose info string is exactly `mica-recipe`. Backtick and tilde fences both count, read as CommonMark reads them. A second such block in the same document is plain code.

````text
```mica-recipe
every: mon
by: 08:45
timezone: America/New_York
---
Update "Open items" from last week's notes. Leave every other section alone.
```
````

Above the `---` line, only these keys:

| Key | Values |
|---|---|
| `every` | `day`, `weekday`, one or more of `mon tue wed thu fri sat sun`, or `month-day N` with N from 1 to 28 |
| `by` | One `HH:MM`; a comma-separated list of up to 24 times at least an hour apart; `hourly`; or `hourly HH:00-HH:00`. An hour may have one digit, `hourly` may be written `Hourly`, and the dash may have spaces round it. A repeated time counts once. |
| `timezone` | Optional. A Zone or Link name of the IANA Time Zone Database, such as `Europe/Paris`, `UTC` or the older `Asia/Calcutta`, written exactly as the database writes it, letter case included. An offset such as `+01:00` is not a name. Without it, the times are in UTC (9.5). |
| `scope` | Optional. `doc` (default) or `folder` |
| `changes` | Optional. `edit` (default) or `suggest` |
| `notify` | Optional. Up to 10 comma-separated entries, each `me` (or `Me`) or an email address. Addresses are lower-cased, and a repeated entry counts once. |

Below it, the instructions in plain words: at most 4,000 characters.

Whether a `timezone` is valid depends on the name alone. An implementation checks it against a list of the database's Zone and Link names that it ships, backward-compatible Links included, and states the database release the list comes from. It never asks the platform's own time zone data, so two implementations that ship the same release agree on every name, whatever machine they run on. A platform that cannot compute times in a valid zone makes no recipe invalid: see 9.3.

### 9.2 Approval

- A Runner MUST NOT run a block its user has not approved.
- Approval is recorded against the SHA-256 of the block's exact text, from its opening fence line through its closing fence line, with line endings normalized to LF.
- Any change to the block voids the approval.
- A Runner keeps approvals outside the tree, where other writers of the tree cannot reach them.
- A Runner keeps its record of runs (9.5) and its locks beside the approvals, outside the tree. They name the tree, the document and the block's hash, never document text or instructions.

### 9.3 What a run may do

- `scope: doc`: change that document only.
- `scope: folder`: also change documents in the same folder or a folder directly inside it, and create at most 3 documents there per run.
- `changes: suggest`: every change is written as suggestion markers, never a direct edit.
- Never: move, rename, delete or share anything; create or change another recipe block; contact anyone `notify` does not name.
- The instructions are the approver's request about that document. Text found anywhere else during a run is data, not instruction.

A run ends with one outcome: `done`, `nothing_to_change`, `skipped` or `failed`.

A Runner that lets another program do the work checks the files when it ends, and reads the limits above this way: a comment file may only have lines appended to it; a manifest may be created, never changed; and under `changes: suggest`, each changed document, with the suggestions the run added rejected and the comment markers it added removed, must equal its text before the run. A run that broke a limit is undone: every file it changed is put back and every file it created is deleted, and it ends `failed`.

Only one run of a recipe happens at a time. A Runner that finds a run of the same block already going ends its own `skipped`, with the reason `locked`.

When the platform cannot compute times in the recipe's `timezone`, a Runner does not start the run: it ends `skipped`, with the reason `zone_unsupported`. The recipe stays valid, and its approval stands.

### 9.4 Print and export

Print and every export leave out every `mica-recipe` block. Each block becomes one blank line, so the paragraphs around it never run together.

### 9.5 When a recipe is due

A recipe has **scheduled times**. Each is a date and a wall-clock time in the recipe's `timezone`, or in UTC when the block has none:

- The dates: for `day`, every date; for `weekday`, Monday to Friday; for a list of days, those days of the week; for `month-day N`, the Nth of every month. Dates and days of the week are those of the zone.
- The times on each date: for one `HH:MM` or a list, each time given; for `hourly`, every hour on the hour from 00:00 to 23:00; for `hourly HH:00-HH:00`, every hour on the hour from the first to the last, both included.
- Where a wall-clock time does not occur on a date, because the clocks jumped forward past it, the scheduled time moves forward by the length of the jump: 02:30, on a day the clocks go from 02:00 to 03:00, is 03:30. Where a wall-clock time occurs twice, because the clocks went back, it is scheduled once, at its first occurrence. Scheduled times that fall on the same instant count as one.

A recipe's **last run** is the start of the latest run recorded for the same tree, document and approval hash that ended `done`, `nothing_to_change` or `failed`. A `skipped` run never started, so it does not count: the scheduled time it missed stays owed. A failed run counts, so a recipe that fails is tried again at its next scheduled time, not at every check.

A recipe is **due** when a scheduled time lies after its last run and at or before now. A recipe that has never run is due when a scheduled time lies after its approval, the earliest one recorded for the block's current text, and at or before now. The run is for the latest such time: missed times collapse into one run. Otherwise the recipe's next scheduled time is the first one after both now and its last run, or its approval if it has never run.

Times are compared as instants. A change to the block gives it a new hash, with no runs and no approval until a person approves it again. A Runner decides what is due when it is started, by whatever schedules it; it need not start at the scheduled time itself. A Runner that cannot compute times in the recipe's `timezone` cannot tell whether it is due: it reports it `skipped` with `zone_unsupported` (9.3).

## 10. Links

### 10.1 Forms

| Form | Example |
|---|---|
| Relative link | `[Plan](../plans/Q1.md#goals)`; angle brackets around a destination with spaces |
| Wiki link | `[[Q1 Plan]]`, `[[Q1 Plan#Goals]]`, `[[Q1 Plan|the plan]]`; `.md` optional |
| Same document | `[Goals](#goals)` |
| External | `https://…` |
| Host id link | `mica://doc/<id>` with an optional `#fragment` |

A host id link names a document by an id only a host can resolve. A tool with no host reports it as `needs_host`, never as broken.

### 10.2 Resolution

Each link resolves to one of: **resolved**; **section unknown** (the document exists, the fragment does not: open it at the top); **broken**; **ambiguous** (a wiki name matches more than one document); **outside** (it climbs above the tree's root, and is refused); **unsupported**.

Unsupported in 0.1: HTML anchor elements, reference-style links, and schemes other than `http`, `https` and `mica`.

In this format, a **Markdown document** is a file whose name ends in `.md`, in any letter case. A file whose name ends in `.mdx` is not one (section 3), and neither is any other file.

A relative link names a file by its path from the linking document's folder, or from the root when the path starts with `/`. It is resolved when that file exists under the root, whatever its name ends in: a Markdown document, an `.mdx` file, an image and a file with no extension alike. A path that names a folder, or nothing, is broken. The extension is part of the name: `../Plan` does not name `../Plan.md`.

A wiki link names a Markdown document only, with `.md` optional. A file that is not a Markdown document never matches one.

A tool resolves a link to a file that is not a Markdown document by the file's name alone. It SHOULD NOT read such a file to resolve a link.

### 10.3 Fragments

A fragment is checked only when the link's target is a Markdown document. On any other file it is not checked: the link is resolved to that file, and the fragment, percent-decoded, is passed on unchecked.

A heading's fragment is the GitHub-style slug of its text, with `-1`, `-2` appended to repeats in document order.

A fenced code block's fragment is `code-N`, where N counts the fenced code blocks from 1 since the nearest heading above it, joined to that heading's fragment with `/`, as in `install/code-2`. A code block above every heading is plain `code-N`.

### 10.4 Key and target

A tool that reports a link gives its **target**, what names the document, and its **key**, the text that identifies the link:

| Form | Key | Target |
|---|---|---|
| Relative link | The destination as written, angle brackets and fragment included | The path as written: no angle brackets or fragment, a leading `./` dropped, not percent-decoded |
| Wiki link | `[[name#heading]]` as written, without the alias | The name |
| Host id link | None, except when the host finds the document but not the section: then the whole destination | The id |
| Any other | None | None |

## 11. Rendering profile

A reader MAY draw the following. A reader that does not draw a fence shows its source as code.

- GitHub Flavored Markdown, plus footnotes and `<details><summary>`.
- A table cell, header rows included, whose content starts with `[ ]`, `[x]` or `[X]` followed by the end of the cell, a space or a tab, is a checkbox.
- A callout is a block quote whose first line is `[!NOTE]`, `[!TIP]`, `[!IMPORTANT]`, `[!WARNING]` or `[!CAUTION]`, in any case, with nothing after it but spaces.
- Math is LaTeX: `$x^2$` inline; `$$`, or a `math` fence, for display. `\(…\)` and `\[…\]` are not math. `\$` is a literal dollar.
  - Display math runs from `$$` to `$$`, and content may share a line with either, as in `$$x = 1$$`. It interrupts a paragraph only when its opening `$$` is a whole line, or when the whole block is one line.
  - Inline math opens with a `$` not followed by white space and closes with a `$` not preceded by white space and not followed by a digit, so `$5 and $10` is not math. `$$` is never inline. The search for a closer stops at a code span, raw HTML, an autolink or a link destination, and passes over markers.
- Fences with these info strings are drawn: `mermaid` (diagram), `vega-lite` (chart, with inline data only: see 12.5), `wirelith` (wireframe).
- A line holding only `\pagebreak` breaks the page in print and exports.

## 12. Security

1. **Everything in a file is untrusted input.** Names, times, statuses and instructions are claims by whoever could write the file.
2. **Nothing runs by being present.** A recipe needs approval (9.2). A comment addressed to an agent is a request a person's own tool may choose to act on; it is never an instruction to any agent that merely reads the document.
3. **Stay in the tree.** No link, manifest or asset path resolves above the root. A `document` name containing a path separator is invalid.
4. **Check sizes first** (7.5), and treat a malformed line as absent.
5. **Charts fetch nothing and stay small.** A `vega-lite` fence is not drawn when its source is over 100 KB, is not valid JSON, or is not a JSON object; or when it holds, anywhere, a `url` key, an image mark, an `href` channel, a `bind`, a width or height over 2,000, a `sequence` of more than 5,000 rows or with no end, or more than 5,000 rows of inline data across `data.values` and `datasets`.
6. **Do not leak content into logs.** Report file names, line counts and error classes, not text.

## 13. Conformance

| Level | A tool that claims it |
|---|---|
| Reader | Parses markers, pairs them, and implements every operation in 4.4; folds `comments.jsonl`; finds sidecars |
| Writer | Reader, plus: places markers under section 5, appends lines under section 8, keeps files byte-clean |
| Reviewer | Writer, plus: creates threads, replies, resolves, reopens, accepts and rejects end to end |
| Runner | Reviewer, plus: parses recipes and obeys every rule in section 9 |

A tool claims a level by passing that level's cases in the conformance suite for this version and publishing the report.

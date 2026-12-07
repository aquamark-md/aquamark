# @aquamark/codemirror

An editor extension, for the `@codemirror/state` and `@codemirror/view`
packages, that makes a Markdown source editor aware of
[AquaMark 0.1](../../spec/spec.md) markers:

- every paired marker is hidden, with its guard, and the cursor steps over it;
- the text a comment is about is highlighted, pending insertions and
  deletions are styled apart, a point comment is drawn as a small dot, and
  resolved threads are drawn quieter;
- orphan markers stay visible as written, so a person can remove them;
- no edit a person makes can leave half a marker or half a pair (see
  [the edit rule](#the-edit-rule));
- commands add comments and suggestions and accept, reject or remove them,
  writing exactly the bytes `@aquamark/core` writes.

Display never changes the document. The extension has no file access and no
UI framework: it reads and writes only the editor's document. Writing thread
lines into the sidecar is the host's job, and the host learns what it needs
through three facets.

Status: 0.1, unstable.

## Install

```sh
npm install @aquamark/codemirror @codemirror/state @codemirror/view
```

`@codemirror/state` (6.4.0 or newer) and `@codemirror/view` (6.33.0 or newer,
for its clipboard filters) are peer dependencies: the host supplies them.

## Example

```js
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { aquamark, addComment, isRefusal, threadStatus } from "@aquamark/codemirror";

const status = new Compartment();
const statusOf = new Map(); // token -> "open" | "resolved" | ..., from the host's thread lines

const view = new EditorView({
  parent: document.querySelector("#editor"),
  state: EditorState.create({
    doc: "The launch moves to the second week of May.\n",
    extensions: [
      aquamark({ onThreadSelected: (token) => showThread(token) }),
      status.of(threadStatus.of((token) => statusOf.get(token))),
    ],
  }),
});

// Comment on the selection.
const result = addComment(view.state, view.state.selection.main);
if (isRefusal(result)) {
  console.log(`cannot comment here: ${result.refused}`);
} else {
  view.dispatch(result);
  // The host now appends the thread's lines for result.token.
}

// When a thread's status changes, reconfigure the facet to redraw.
statusOf.set("q7Lw2RtY9pXa", "resolved");
view.dispatch({ effects: status.reconfigure(threadStatus.of((token) => statusOf.get(token))) });
```

## API

### `aquamark(options?): Extension`

Everything: the marker index, decorations, atomic markers, the edit rule,
the clipboard filters and, unless `theme: false`, the default theme.

| Option | Type | Same as |
|---|---|---|
| `onThreadSelected` | `(token: string \| null) => void` | `threadSelected.of(...)` |
| `threadStatus` | `(token: string) => ThreadStatus \| undefined` | `threadStatus.of(...)` |
| `newThreadToken` | `() => string` | `newThreadToken.of(...)` |
| `theme` | `boolean`, default `true` | the default theme |

### Facets

- `threadSelected: Facet<(token: string | null) => void>`: called when the
  main selection head enters or leaves a thread's text. Calls are made just
  after the update, never during it, so a callback may dispatch.
- `threadStatus: Facet<(token: string) => ThreadStatus | undefined>`, with
  `ThreadStatus = "open" | "resolved" | "accepted" | "rejected"`. A thread
  whose status is `resolved` is drawn quieter. Provide it through a
  `Compartment` and reconfigure it when the answers change.
- `newThreadToken: Facet<() => string>`: the token for a new thread. Without
  it, commands mint one with core's `markers.mintToken`.

### Commands

Each is a pure function of an `EditorState`. It returns a `ThreadEdit`, a
transaction spec with the thread's `token`, to pass to `view.dispatch`, or a
`Refusal`, `{ refused: string }`, where `refused` is the code core refused
with (for example `inside_code_block`, `inside_suggestion`,
`inside_front_matter`) or `nothing_to_change`.

```ts
addComment(state: EditorState, range: { from: number; to: number }, token?: string): CommandResult
addSuggestion(state: EditorState, range: { from: number; to: number }, replacement: string, token?: string): CommandResult
acceptSuggestion(state: EditorState, token: string): CommandResult
rejectSuggestion(state: EditorState, token: string): CommandResult
removeThread(state: EditorState, token: string): CommandResult
isRefusal(result: CommandResult): result is Refusal
```

A token given as an argument wins; otherwise the `newThreadToken` facet's;
otherwise a new random one. Each command runs core's
`placement.addComment`, `placement.addSuggestion`, `markers.accept`,
`markers.reject` or `markers.remove` on the whole document, read with the
state's line break, and emits one change covering what lies between the
common prefix and suffix of the old and new text, so the result is
byte-for-byte what core returns. Core adjusts the range as spec section 5
requires.

View commands, for key bindings and menus, return `false` when there is
nothing to do or core refuses:

- `commentOnSelection`: comment on the main selection;
- `acceptSelectedSuggestion`, `rejectSelectedSuggestion`,
  `removeSelectedThread`: act on the thread the cursor is in.

### Helpers

- `selectedThread(state): string | null`: the token of the innermost thread
  whose text holds the main selection head. A point comment counts from its
  open marker to its close marker.
- `dropMarkers(text): string`: the text with every marker-shaped string, and
  the guard before it, removed. The clipboard filters use it.

## The edit rule

*Widen to the whole marker, and keep a marker whose partner the edit does not
also remove.*

1. A change that cuts into a paired marker, its guard included, widens to
   cover the whole marker. A point insertion inside one moves to the edge on
   the thread's side: after an open marker, before a close marker.
2. A paired marker inside a change is removed only if the same transaction
   also removes its partner. Otherwise the change is split around it: the
   marker and its guard stay, and only the text around them changes. Text the
   change inserts goes where the change starts, or just after the kept
   markers the change starts with, so typing over a selection that starts at
   a comment's beginning stays in the comment. A pair left with nothing
   between it is a point comment, which is valid.
3. A change that covers a whole pair removes it. The thread is then
   detached, and recording that is the host's job.
4. Orphan markers are visible, and are edited like any other text.
5. Text a person inserts never brings markers in: typing, paste and drop,
   from inside or outside the editor, have marker-shaped text and its guard
   removed.
6. When Backspace or Delete would remove only hidden markers, whether one
   that must stay or a whole point comment, it steps over them and deletes
   the next character instead. One keystroke never removes a thread the
   person cannot see; selecting across a point comment and deleting still
   removes it, as rule 3 says.
7. A line move or a character transposition that rule 1 or 2 would have to
   change is refused, so no marker is moved away from its partner. A move
   that carries whole pairs, or no marker, goes through.

Copy and cut put text on the clipboard with every marker and guard removed,
so markers never travel between documents.

The rule applies only to edits a person makes: transactions whose user event
is `input.*`, `delete.*` (cut is `delete.cut`) or `move.*`. Undo and redo,
this package's commands, and transactions from the host or a remote peer
without a user event pass untouched, so undo and redo restore the exact
bytes.

When the browser edits on its own instead of through a command (input
methods, spellcheck, mobile keyboards, or a host without CodeMirror's
standard key bindings), the change the editor reads back from the page can
span hidden markers the keystroke never meant to touch. Such a change
(`input.type`, a composition, or a native `delete.backward` or
`delete.forward`) that no selection covered is first reduced to what it does
to the visible text, so the markers in it stay where they are. Typing over a
selection, paste and drop are not reduced.

Hosts should still keep the standard deletion and cursor bindings
(`defaultKeymap`, or `basicSetup`): without them, a native Backspace or Delete
next to a hidden marker can do nothing, and arrow keys can stop at one.

## Theme

Classes: `am-anchor`, `am-anchor-resolved`, `am-anchor-selected`,
`am-insert`, `am-delete`, `am-resolved` (a resolved suggestion),
`am-point`, `am-orphan`. Marked text and the point widget carry the thread's
token in `data-am-thread`.

The default theme has rules for light and dark editors, built on CSS
variables a host may set on the editor or any element around it:
`--am-anchor-bg`, `--am-anchor-selected-bg`, `--am-anchor-resolved-opacity`,
`--am-insert-color`, `--am-delete-color`, `--am-point-color` and
`--am-orphan-color`.

The dark rules apply when the editor's theme is marked dark. They set no
background: the host's dark theme must give the editor a dark background,
or the light dark-mode colours sit on a light page.

## License

MIT

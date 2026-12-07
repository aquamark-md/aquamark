# AquaMark for Obsidian

A plugin for Obsidian that lets you comment on notes and suggest changes to
them in the AquaMark format: invisible HTML-comment markers in the note, and
an append-only `comments.jsonl` beside it, in the note's `.mica/` sidecar
folder (spec sections 4 to 8). Other tools that read the format, such as the
`aquamark` command, see the same threads.

Licence: MIT. See [LICENSE](../../LICENSE) at the root of this repository; the
release folder carries a copy.

## What it does

- **Commands** (no default hotkeys; assign your own):
  - Comment on selection
  - Suggest a change to the selection (a replacement, a deletion when the new
    text is empty, an insertion when nothing is selected)
  - Reply to, resolve or reopen the thread at the cursor
  - Accept or reject the suggestion at the cursor
  - Show review threads
- **Review threads panel**: the threads of the note you last opened in an
  editor. Each shows its comments and replies, its status (open, resolved,
  accepted, rejected), whether its markers are still in the note (anchored or
  detached), and a suggestion's old and new text. Buttons reply, resolve,
  reopen, accept and reject.
- **In the editor** (live preview and source mode), through the
  `@aquamark/codemirror` extension:
  - markers and their guards are hidden, and the cursor steps over them;
  - the text a comment is about is highlighted, a suggestion's inserted and
    deleted text are styled apart, a point comment is a small dot, and
    resolved threads are drawn quieter;
  - an edit you make can never leave half a marker or half a pair; cut, copy
    and paste carry no markers, so markers never travel between notes;
  - when the cursor enters a thread's text, the panel highlights that thread;
    clicking an anchored thread in the panel selects its text in the editor.
- **Names are shown as written.** A name in the file is a claim: anyone can
  type any name. The panel shows it as plain text, with "via <agent>" when a
  line was written by an agent for that person, and never marks it as
  verified.
- **Storage** follows spec sections 6 to 8: the sidecar is found by its
  manifest, then by thread token; a sidecar found by token has its manifest
  repaired; lines are only appended and read back; lines of a kind the plugin
  does not know are kept as they are; conflict copies of `comments.jsonl`
  (any other `comments*.jsonl` in the same folder) are shown merged, and their
  missing lines are appended to `comments.jsonl` on the next write. The copy
  itself is left in place.
- **Rename and move**: when you rename a note, its sidecar's manifest is
  updated. When you move a note to another folder, its sidecar folder moves
  with it. If the new folder already has a sidecar with the same key, or more
  than one sidecar fits the note, nothing is changed and a notice says so.
- **One edit at a time**: a change to the note is applied through its editor
  (so it can be undone) or, for a note that is not open, through the vault. It
  is refused if the note changed while the action ran (spec 8.5). In an open
  note, comment, suggest, accept and reject run the extension's own command
  and dispatch its transaction only if it gives exactly the text the plugin
  planned with `@aquamark/core`; otherwise nothing is written.
- **Refusals**: nothing is written until your name is set; an `.mdx` file never
  gets a marker; an ambiguous sidecar is never written to; a marker that
  cannot be placed under spec section 5 is refused with the reason.

## Requirements

Obsidian 1.10.0 or newer (`minAppVersion` in `manifest.json`). This was
inferred from the app's type package, not tested against each release: from
1.10.0 the `obsidian` package pins `@codemirror/view` 6.38.1, while earlier
releases declare only `^6.0.0`, and `@aquamark/codemirror` needs
`@codemirror/view` 6.33.0 or newer for its clipboard filters. As a safety net,
the plugin checks at load time that the editor has those filters. If it does
not, the editor extension is left out, one notice says why, and the commands
and the panel still work, writing through the vault.

## Setup

1. Build the release folder from the repository root:

   ```sh
   pnpm install
   pnpm build
   pnpm --filter @aquamark/obsidian release
   ```

   This writes `adapters/obsidian/dist/release/` with `main.js`,
   `manifest.json`, `styles.css` and `LICENSE`. It creates no repository and
   no release.

2. Copy those files into `<vault>/.obsidian/plugins/aquamark/` (the
   `.obsidian` part is your vault's configuration folder, if you renamed it),
   then turn on the plugin under Settings → Community plugins.

3. Under Settings → AquaMark, set **Your name**. Every line the plugin writes
   is attributed to this name, exactly as typed, without `via`.

## Syncing

Obsidian's own sync service does not sync files or folders whose names start
with a dot, other than the vault's configuration folder (Sync settings help
page). So `.mica/` folders, and the comments in them, do not travel through
it; the markers in the notes do. The Obsidian documentation says nothing about
dot folders for third-party sync tools; check your tool's own settings.

## Privacy

The plugin makes no network requests, collects nothing, and reads and writes
only inside the vault: the notes, and the `.mica/` folders beside them through
the vault's file adapter. It uses no desktop-only API, so it is not marked
desktop-only. Errors name files and error codes, never note text, comment
bodies or names.

## What is untested

The logic is tested against a fake file adapter (`test/`), and the bundle is
built and checked in CI. The plugin itself has not been run inside the app;
[TESTING.md](TESTING.md) is the manual checklist for that. In particular,
these are unverified: whether the app's `rename` event fires for moves between
folders (the handler covers both cases from the old and new path); how the
extension's default theme looks in the app's light and dark themes; whether
the minimum app version is right (see Requirements); and behaviour on mobile.

## Development

```sh
pnpm --filter @aquamark/obsidian build      # dist/main.js
pnpm --filter @aquamark/obsidian typecheck
pnpm test                                    # from the root; includes adapters/*/test
```

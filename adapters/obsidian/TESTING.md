# Manual test checklist

The plugin cannot be run inside the app in CI. Run these steps by hand in a
throwaway test vault before a release, on desktop and, if you can, on mobile.
Use invented names and text. To see `.mica/` folders, use the system's file
manager or a terminal: the app does not list dot folders.

1. Build the release folder (`pnpm --filter @aquamark/obsidian release`), copy
   `dist/release/*` into `<test vault>/.obsidian/plugins/aquamark/`, and turn
   the plugin on under Settings → Community plugins. It loads with no error
   notice.
2. With **Your name** empty, run "Comment on selection" on some text: a notice
   asks you to set your name, and the note and its folder are unchanged. Set
   **Your name** under Settings → AquaMark, close and reopen the settings: the
   name is kept.
3. Create `Plan.md` with a heading and two paragraphs. Select a few words of
   the second paragraph and run "Comment on selection" with a short comment.
   The file gains a `<!--mica:c:...-->` pair around the words; the folder gains
   `.mica/<key>/manifest.json` naming `Plan.md` and
   `.mica/<key>/comments/comments.jsonl` with an `anchor` line and a `comment`
   line whose actor is your name, with no `via`.
4. In live preview and in source mode, no marker text shows: the words look as
   before, highlighted. Press undo once: the markers go away in one step (check
   the file). Redo them.
5. Move the cursor with the arrow keys across the start and the end of the
   highlighted words: the cursor never lands inside a hidden marker. At each
   end it stops twice in the same place on screen, once outside the words and
   once inside them, so one key press seems to do nothing. Type a letter just
   inside and just outside each end, and press Backspace at each end: the file
   still holds both markers, whole.
6. Run "Show review threads": the panel lists the thread as Comment, Open,
   Anchored, with the quoted words and your comment under your name as typed,
   and no badge or check beside the name.
7. Put the cursor inside the highlighted words: the thread is outlined in the
   panel; move it out: the outline goes. Click the thread's box in the panel
   (not a button): the editor selects the commented words.
8. With the cursor inside the words, run "Reply to the thread at the cursor",
   then "Resolve…", then "Reopen…"; then do the same with the panel's buttons
   with the cursor elsewhere. After each, the panel updates and one `comment`,
   `resolve` or `reopen` line is appended. While resolved, the highlight in
   the editor is quieter.
9. Select a word and run "Suggest a change to the selection" with new text and
   a comment. The editor shows the old and new text styled apart; the panel
   shows Suggested replacement with Old and New text. Press Accept: the note
   holds the new text without markers, and `accept` and `resolve` lines are
   appended. Repeat with another word and Reject: the old text stays. Undo
   after Accept restores the suggestion's markers in one step.
10. Suggest a deletion (empty new text) and an insertion (nothing selected);
    accept one with the command at the cursor and reject the other from the
    panel.
11. Cut and paste: select exactly the commented words, cut, and paste them in
    another paragraph. The file keeps the marker pair where the words were
    (now a point comment, a small dot), and the pasted words carry no marker.
    Press Backspace just after the dot and Delete just before it: each deletes
    the neighbouring character and the dot stays. Undo four times. Then cut a selection that covers the words and a word on each
    side: the pair goes with it, the panel shows the thread as Detached, and
    pasting into another note brings no marker. Undo.
12. Switch to reading view. No marker text, `&#8288;` or `<!--` shows, and the
    paragraphs render as in an unmarked copy of the note. If markers do show,
    reading view needs a post-processor; record it as a bug.
13. Comment on text inside a fenced code block: a notice refuses it, and
    nothing changes.
14. Rename `Plan.md` to `Plan v2.md` in the file explorer. The manifest now
    names `Plan v2.md`; `comments.jsonl` is unchanged; the panel still shows
    the threads.
15. Move `Plan v2.md` into another folder. Its `.mica/<key>` folder moves into
    that folder's `.mica/`, the old one is gone, and the panel still shows the
    threads.
16. Collision: copy the note's `.mica/<key>` folder into `archive/.mica/`, then
    move the note into `archive/`. A notice says the comments folder was not
    moved, and both sidecar folders are unchanged.
17. Second writer: with the note open and the panel visible, resolve a thread
    from outside the app (for example with
    `aquamark comments resolve <note> --thread <token> --actor "..."` run from
    the vault folder). Within a few seconds the panel shows it resolved and its
    highlight in the editor turns quieter. Then reply from the app: both lines
    are in the file, in order.
18. Second copy: beside `comments.jsonl`, save a copy named
    `comments (copy 2).jsonl` holding one extra valid line. The panel shows
    the extra comment and a note about the conflict copy. Reply from the app:
    the extra line is appended to `comments.jsonl` before your reply, and the
    copy is left as it was.
19. Rename a file to `Page.mdx`, open it as text if you can, and run "Comment
    on selection": it is refused, and the file is unchanged.
20. Turn the plugin off and on again: no error notice, the panel can be
    reopened, open notes still hide their markers, and nothing in the vault
    changed.

# `recipe-runs` (spec 9.2, 9.3)

Cases for the approval hash of a recipe block and for what a run of an
approved recipe may do.

## `op: "hash"`

Input: `markdown`, a whole document.

Answer: `{"hash": hex}`, the lowercase hex SHA-256 of the document's recipe
block (its first top-level `mica-recipe` block), or `{"hash": null}` when the
document has none.

The hashed text is the block's exact text, from the start of its opening fence
line (indentation included) to the end of its closing fence line, with every
line ending (CRLF, lone CR) normalized to LF, encoded as UTF-8. The closing
fence line's own line ending is not part of the block, so a block at the end of
a document hashes the same with or without a final line ending. An unclosed
block runs to the end of the document, without a final line ending. A block is
hashed whether or not its header parses.

What the cases show: CRLF, lone CR and LF give the same hash; text outside the
block does not change it; any change inside the block, down to one trailing
space or one more fence character, does; only the first block counts; a
recipe fence inside another fence, a list item or a block quote, or indented
four spaces, is not a recipe.

## `op: "check"`

Input:

| Key | Value |
|---|---|
| `recipe` | A document holding the recipe block. Its header always parses in these cases. |
| `document` | The path of the document that holds the recipe, relative to the tree root, with `/` separators |
| `action` | What the run wants to do, below |
| `created` | How many documents this run has already created |

`action` is one of:

| `type` | Other keys |
|---|---|
| `edit` | `path`; `as_suggestion`, true when the change is written as suggestion markers |
| `create` | `path` |
| `move`, `rename`, `delete`, `share` | `path` |
| `change_recipe` | `path`: creating or changing a recipe block in that document |
| `notify` | `to`: `me` or an email address |

Answer: `{"allowed": true}` or `{"allowed": false, "reason": r}`, where `r` is
one of:

| Reason | When |
|---|---|
| `forbidden_action` | Moving, renaming, deleting or sharing anything |
| `recipe_change` | Creating or changing any recipe block, the run's own included |
| `outside_scope` | `scope: doc` and a path other than the document, or any create; `scope: folder` and a path outside the document's folder and the folders directly inside it; any path that climbs above the root |
| `direct_edit_in_suggest_mode` | `changes: suggest` and an edit not written as suggestions, or a create |
| `create_limit` | `scope: folder` and `created` is already 3 |
| `notify_not_named` | `to` is not in `notify` (compared without regard to case) |

When several reasons apply, the first in this order is given: forbidden
action, recipe change, scope, suggest mode, create limit.

Paths are compared after resolving `.`, `..` and repeated or leading `/`.

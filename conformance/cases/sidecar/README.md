# `sidecar` (spec 6)

Cases for the sidecar layout, the manifest and the lookup of spec 6.3. Every
input has `area: "sidecar"`, `op` and `name`, and `files`: a small tree as a
map from path to file text. Paths are relative to the tree root, with `/`
separators. A folder exists when a file is inside it.

The layout is:

```text
<folder>/<document>
<folder>/.mica/<key>/manifest.json
<folder>/.mica/<key>/comments/comments.jsonl
<folder>/.mica/<key>/assets/...
```

A path that climbs above the root answers `{"error": "outside"}`.

## Rules these cases fix

- Only the folders directly inside the document's own `.mica` folder whose
  names match `[A-Za-z0-9._-]{1,128}` are sidecars. The folder's name is the
  key, whatever the manifest's `key` says.
- A manifest counts when it is a JSON object whose `aquamark`, `key` and
  `document` are strings, and `document` is a non-empty file name: not `.` or
  `..`, and without `/` or `\`. It names the document when `document` equals
  the document's file name exactly.
- Step 2 looks at sidecars with no valid manifest, or whose manifest names a
  document that does not exist in the folder. A sidecar whose manifest names
  another existing document belongs to that document and is never taken by
  token. A token counts when it appears in any marker in the document, paired
  or not: `<!--mica:c:T-->`, `<!--mica:s+:T-->`, `<!--mica:s-:T-->`,
  `<!--mica:s:T-->`, `<!--/mica:c:T-->` or `<!--/mica:s:T-->`. A comments
  file over 2 MiB is not read and does not count.

## `find`

Input: `files`, `document`. Answer:

- `{"status": "found", "via": "manifest" | "token", "key"}`
- `{"status": "none"}`
- `{"status": "ambiguous_sidecar", "keys": [...]}`, keys sorted by code unit

## `ensure`

Input: `files`, `document`, `new_key`. Finds the sidecar; when found by token,
repairs its manifest; when there is none, creates one with key `new_key`.
Answer: `{"key", "via": "manifest" | "token" | "created", "manifest"}`, where
`manifest` is the parsed `manifest.json` afterwards. A repaired manifest keeps
its unknown keys and gets `"aquamark": "0.1"` if it had none, the folder's key
and the document's name. Errors: `ambiguous_sidecar` (nothing is written),
`sidecar_exists` when `new_key` is already a folder, `invalid_key`.

## `move`

Input: `files`, `from`, `to`. Moves or renames a document (spec 6.3, last
paragraph): a rename in the same folder updates the manifest; a move to another
folder moves the whole sidecar folder to the new folder's `.mica` and updates
the manifest. A sidecar found by token is repaired on the way.

Answer: `{"paths": [...], "manifests": {...}}`: every path in the tree
afterwards, sorted by code unit, and every `manifest.json` under a `.mica`
folder, parsed. Errors, with nothing changed: `not_found` (no such document),
`exists` (the destination exists), `sidecar_exists` (the destination folder
already has a sidecar with that key), `ambiguous_sidecar`, `outside`.

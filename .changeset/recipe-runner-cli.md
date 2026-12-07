---
"@aquamark/cli": patch
---

Add `recipes due`, which lists the approved recipes that are due and changes nothing, and `recipes run`, which runs each due, approved recipe with a program the user names after `--`, started with no shell in the tree root, then checks the tree and undoes a run that broke a limit of spec 9.3. Runs are recorded in `runs.jsonl` and locked with files in `locks/`, both in the config directory beside the approvals. The runner verifies and reverts inside the root only; it is not a sandbox.

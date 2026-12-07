# Using AquaMark with OpenKnowledge

> [!WARNING]
> **Do not edit notes that hold AquaMark threads in OpenKnowledge's editor.**
> Saving a note there rewrites its HTML comments. It adds a space inside each
> one, so `<!--mica:c:…-->` becomes `<!-- mica:c:… -->`, which is no longer a
> marker, and it joins comments that sit side by side into one, which cannot
> be undone. The note's comments and suggestions then come loose from their
> text. Found by running the 215 marked documents in this repository's
> conformance cases through the Markdown serializer OpenKnowledge 0.89.21 uses
> when it saves: 196 changed. Its documentation describes the added space.
> Reading notes, and the MCP server and skill below, save no notes and are
> not affected.

These are the setup steps that were run and checked.

The examples use a project folder called `harbor-notes`.

## The MCP server

OpenKnowledge's documentation says it has no MCP client of its own: other MCP
servers go in the configuration of the agent tool that uses them. Wherever that
tool starts MCP servers over stdio, the AquaMark server is started with:

```sh
npx --yes @aquamark/mcp
```

Checked: run from `harbor-notes`, the server answered `initialize` and
`tools/list` over stdio and listed 16 tools.

## The skill

OpenKnowledge's documentation says a project skill is a folder holding
`SKILL.md` inside the project's agent skills folder, and that `.agents/skills/`
is used when `.agents/` exists. From `harbor-notes`, with a clone of this
repository at `../aquamark`:

```sh
mkdir -p .agents/skills/aquamark
cp ../aquamark/skills/aquamark/SKILL.md .agents/skills/aquamark/SKILL.md
```

Checked: the copy is the same, byte for byte, as the repository's file, and its
front matter has the `name` and `description` fields the documentation asks
for.

Not checked: whether OpenKnowledge lists or uses the skill.

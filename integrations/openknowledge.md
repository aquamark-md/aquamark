# Using AquaMark with OpenKnowledge

These are the setup steps that were run and checked. OpenKnowledge itself was
not run: its command needs Node.js 24 or newer, and the machine used for the
check had Node.js 22. These notes do not say how OpenKnowledge treats AquaMark
files.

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

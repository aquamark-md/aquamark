# Implementations

Tools that read or write AquaMark files, with the level they claim under spec
section 13 and a link to their published conformance report.

| Implementation | Language | Claimed level | Report |
|---|---|---|---|
| `@aquamark/core`, `@aquamark/cli`, `@aquamark/mcp` (this repository) | TypeScript | Reader | [conformance/reports/aquamark-js.md](conformance/reports/aquamark-js.md) |

The reference implementation passes every Reader case. It also passes every
Writer case except two placement cases whose selections do not occur in their
documents; those cases are defective and are listed as expected failures, so
it does not claim Writer until they are fixed. The suite has no end-to-end
Reviewer cases yet, and no tool here runs recipes, so neither Reviewer nor
Runner is claimed.

To add an implementation, run the conformance suite against it with
`--strict`, publish the report, and open a pull request adding a row.

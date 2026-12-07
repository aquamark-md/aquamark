# Implementations

Tools that read or write AquaMark files, with the level they claim under spec
section 13 and a link to their published conformance report.

| Implementation | Language | Claimed level | Report |
|---|---|---|---|
| `@aquamark/core`, `@aquamark/cli`, `@aquamark/mcp` (this repository) | TypeScript | Writer | [conformance/reports/aquamark-js.md](conformance/reports/aquamark-js.md) |

The reference implementation passes every case in the suite, Reader and
Writer, with no expected failures, so it claims Writer. The suite has no
end-to-end Reviewer cases yet, and no tool here runs recipes, so neither
Reviewer nor Runner is claimed.

To add an implementation, run the conformance suite against it with
`--strict`, publish the report, and open a pull request adding a row.

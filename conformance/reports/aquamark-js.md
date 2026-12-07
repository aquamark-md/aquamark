# Conformance report

Implementation command: `node packages/core/dist/conformance/adapter.js --batch`

| Area | Cases | Pass | Expected failures | Failures | Unsupported |
|---|---:|---:|---:|---:|---:|
| chart-policy | 30 | 30 | 0 | 0 | 0 |
| links | 52 | 52 | 0 | 0 | 0 |
| markdown-extensions | 15 | 15 | 0 | 0 | 0 |
| markers | 16 | 16 | 0 | 0 | 0 |
| math-delimiters | 79 | 79 | 0 | 0 | 0 |
| placement | 45 | 43 | 2 | 0 | 0 |
| recipe-blocks | 12 | 12 | 0 | 0 | 0 |
| recipe-runs | 60 | 60 | 0 | 0 | 0 |
| recipe-schedules | 46 | 46 | 0 | 0 | 0 |
| sidecar | 45 | 45 | 0 | 0 | 0 |
| table-breaks | 28 | 28 | 0 | 0 | 0 |
| threads | 149 | 149 | 0 | 0 | 0 |
| **total** | 577 | 575 | 2 | 0 | 0 |

## Expected failures

- `placement/a-point-inside-a-span-moves-before-its-backticks`: The case selects "illing/", which does not occur in its document; the fixture text was renamed but the selection was not.
- `placement/inside-a-paragraph-s-code-span-widens-to-the-span`: The case selects "atalogue.p", which does not occur in its document; the fixture text was renamed but the selection was not.

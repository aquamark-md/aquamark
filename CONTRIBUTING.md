# Contributing to AquaMark

Thank you for helping. AquaMark is a small format with a few reference tools,
and it stays small by being careful about what goes in.

## Setup

You need Node 22 or newer and pnpm (the version is pinned in `package.json`).

```sh
pnpm install
pnpm build
pnpm lint
pnpm typecheck
pnpm test
pnpm conformance
```

`pnpm conformance` runs every case in `conformance/cases` against the
reference implementation and writes a report under `conformance/reports`.

## Layout and ownership

- `spec/`: the specification. Changes follow the RFC rule below.
- `packages/core/src/<module>/`: one folder per part of the format. Public
  function signatures and the shared types in `src/types.ts` are a contract:
  change one in its own small pull request that updates every user of it.
- `packages/cli`, `packages/mcp`: the tools, built only on `@aquamark/core`.
- `conformance/`: cases and the runner. Never change an expectation to make
  code pass. A case an implementation cannot pass goes in that
  implementation's `xfail.json` with a one-line reason.

## Tests

Unit tests live in `packages/<name>/test/` and run with Vitest. Every change
to behaviour comes with a test, and every rule of the spec that can be tested
should have a conformance case.

## Changesets

A change that affects a published package needs a changeset:

```sh
pnpm changeset
```

## Sign your work (DCO)

Every commit must carry a `Signed-off-by` line certifying the
[Developer Certificate of Origin](https://developercertificate.org/):

```sh
git commit -s
```

`Signed-off-by` is the only trailer accepted; CI rejects any other. Commit with
your code host's noreply email address: CI rejects any other address.

## RFCs for syntax changes

Anything that changes what a valid file looks like (markers, sidecar layout,
line kinds, recipe keys, link forms, the rendering profile) needs an RFC
first:

1. Open an issue titled `RFC: <short name>` describing the problem, the
   proposed syntax, what existing files it affects, and how a reader that does
   not know the change behaves.
2. Leave it open for at least 14 days for comment.
3. Once maintainers accept it, the spec change, conformance cases and the
   reference implementation land together.

Fixes to wording that do not change meaning do not need an RFC.

## Rules for public content

This repository is public, including its full history. Before you push:

- Use only invented people, companies and products in examples, fixtures and
  tests.
- Do not name other products, formats or services, except names the spec
  itself uses (fence info strings, the base syntax) and the package names of
  dependencies.
- Never log document content. Errors and logs report file names, line counts
  and error classes, never document text, comment bodies or names.
- Write commit messages and pull request descriptions yourself, in plain
  words. Do not add attribution lines of any kind; only `Signed-off-by`.
- Every source file starts with `// SPDX-License-Identifier: MIT` and no other
  header.

CI checks headers, commit trailers, commit email addresses and a private list
of terms the project does not publish.

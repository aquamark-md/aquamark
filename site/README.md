# The AquaMark website

A small static site, built by one script, [build.mjs](build.mjs):

- `index.html`: what AquaMark is, with links to the specification, the
  source and the review app;
- `spec/`: the specification, rendered from [spec/spec.md](../spec/spec.md),
  with a fragment on every heading;
- `app/`: the hosted review app, copied from `packages/desk/dist/hosted`.

The pages load only their own style sheet: no script, no font, no image
from anywhere, no cookies and no tracking. Raw HTML in the specification is
shown as text. Every link is relative, except links to the source, so the
site works from the root of any domain.

## Build

```sh
pnpm install
pnpm build          # builds every package, then the site into site/dist
node site/build.mjs --out <folder>
```

The site is not published to any registry, and nothing in this repository
deploys it on its own.

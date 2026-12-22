🇫🇷 [Version française](../translation/fr/docs/development.md)

# Development

Prerequisite: Node.js 24 or newer.

```sh
npm install
npm run check   # lint (Biome) + typecheck (tsc) + tests (Vitest)
npm run build   # compiles into dist/
npm run format  # fixes formatting
npm run bench   # reproducible benchmark (BENCHMARKS.md)
```

The GitHub Actions CI runs at each push to `main` and on each pull request (free for a public
repository on the standard runners), and by hand: Actions tab, CI workflow, "Run workflow". A
newer push cancels the run it replaces. Linux does
everything (lint, types, every test, build, Node 24 and 26). Windows runs the tests once, for
its paths and data folder; macOS runs only the sandbox tests. Once they pass, the standalone
binary is built and tried, for Linux and Windows at each run, so that a broken build shows before
a release. A release runs the same CI and builds every system (one runner each: Node builds a
binary from the node it runs on), then attaches those binaries: nothing is built twice.

The version number follows the release's tag by itself: publishing a release tagged `v0.6.0`
writes 0.6.0 into the project before the binaries are built (`scripts/set-version.mjs`), then
pushes that change to `main`. There is no need to change it by hand before a release.
Its notes start from `.github/RELEASE_TEMPLATE.md`, to copy into the release.

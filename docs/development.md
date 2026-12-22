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

The GitHub Actions CI runs at each push to `main` or a `dev/` branch and on each pull request (free
for a public repository on the standard runners), and by hand: Actions tab, CI workflow, "Run
workflow". A newer push cancels the run it replaces. Linux does everything (lint, types, every test,
build, Node 24 and 26). Windows runs the tests and the install script once, for its paths and data
folder; macOS runs only the sandbox tests. Another job installs the systemd service, updates an old
version that is several releases behind, and builds a version from source. Once they pass, the
standalone binary is built and tried, for Linux and Windows at each run, so that a broken build
shows before a release. A release runs the same CI and builds every system (one runner each: Node
builds a binary from the node it runs on), then puts those binaries in a draft: nothing is built
twice.

A release starts from Actions > Release > Run workflow, never by hand: the workflow writes the
version number, builds, and leaves a draft to complete and publish. The steps are in
[CONTRIBUTING.md](../CONTRIBUTING.md#publishing-a-release).

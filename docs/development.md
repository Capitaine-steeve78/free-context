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

## Finding a bug: dev mode

Settings > General > Dev mode, in the dashboard, or `{ "enabled": true }` in `dev.json` of the data
folder. Off by default. Each process of Free-Context then adds a line of JSON to `debug.log`, in the
same folder, for each start and end, tool call, hook, HTTP request, update, message on stderr and
crash, with its duration and its result or error.

- The file stays on the machine: nothing in Free-Context sends it, and the dashboard does not serve it.
- Tokens, keys and passwords of known shapes are masked, and the home folder is written `~`. This is not
  a guarantee: read the file before you share it. An agent you ask to read it sends what it reads to
  its model.
- Each text is cut at 2,000 characters. Past 5 MB the file becomes `debug.log.old`, in place of the one
  before: 10 MB at most.
- On a team server, only an admin can turn it on, and it holds the requests of every member. A light
  client's own processes follow the `dev.json` of their machine, to be written by hand.

In the code, `debug()` and `traced()` of `src/core/debug.ts` add an event.

## Stored data

An admin can go back to an earlier version, so that version must be able to read what this one wrote:
add tables and columns (with a default value), never remove, rename or change the meaning of one that
an earlier version reads. The CI checks it with the newest release (`scripts/test-upgrade.mjs`).

## Releases

A release starts from Actions > Release > Run workflow, never by hand: the workflow writes the
version number, builds, and leaves a draft to complete and publish. The steps are in
[CONTRIBUTING.md](../CONTRIBUTING.md#publishing-a-release).

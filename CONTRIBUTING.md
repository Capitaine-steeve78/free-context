🇫🇷 [Version française](translation/fr/CONTRIBUTING.md)

# Contributing

Thank you for helping. A few rules keep the project free and easy to read.

## Clean room

Free-Context is written from scratch. Never copy or adapt code, texts or tests from context-mode,
and do not read its source while working on a matching feature. Public documentation of agents
and APIs is fine. Details in [CLEAN-ROOM.md](CLEAN-ROOM.md).

## Getting started

```sh
npm install
npm run check   # must pass before any pull request
npm run bench   # if you touch search, chunking or the tools' output
```

## Code style

- Code, comments, messages and docs are in English. Each doc (`*.md`) also has a French
  version at the same path under `translation/fr/` (`docs/x.md` → `translation/fr/docs/x.md`);
  update both.
- Write for a human reader: clear names, and comments that explain why, not what.
- `src/core` stays pure: no import of `adapters` or `providers`, no network.
- A known limit gets a comment: `shortcut: <the limit>, <when to upgrade>`.
- New logic comes with a test. Tests never run dangerous commands, even ones that should be
  blocked: use a harmless command and a custom rule instead.
- Biome formats the code (`npm run format`); Markdown is not formatted automatically.

## Adding an agent

1. Write `src/adapters/<agent>.ts` implementing `AgentAdapter` (`src/adapters/types.ts`).
2. Add real hook payloads, taken from the agent's public docs, in `test/fixtures/<agent>.json`.
3. Register it in `src/adapters/index.ts`; `test/adapter-contract.ts` then checks it.

## Publishing a release

Do not change the version number by hand: it comes from the release's tag. Publish a release
tagged `vX.Y.Z` (notes from `.github/RELEASE_TEMPLATE.md`); the release workflow runs the CI,
builds the binaries with that number, attaches them, then pushes "Version X.Y.Z" to `main`.
That push comes after the tag, so the tag's own source still carries the previous number; to
build a tag yourself, run `node scripts/set-version.mjs vX.Y.Z` first (see
[docs/install.md](docs/install.md#build-from-source)).

A version to test is a plain version published as a pre-release (`v0.6.0`); its fixes go in the
next number (`v0.6.1`), and a version found good is then marked as a full release. No suffix such
as `-dev001`: GitHub lists those out of order. Updates take the highest version of the channel
(`prerelease`: pre-releases too; `stable`: full releases only, or the newest pre-release while
there is none). Only tags starting with `v` and a digit are versions: another release gets no
binaries and is never offered as an update.

The install scripts look for an asset named `free-context.tgz` on the latest GitHub release.
To make one: `npm pack`, rename the file to `free-context.tgz`, and attach it to the release.
Without it, the scripts build from the release's source.

## Pull requests

One topic per pull request, with what changed and how you checked it. The CI runs on each pull
request; run `npm run check` on your machine first.

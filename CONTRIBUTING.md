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

The install scripts look for an asset named `free-context.tgz` on the latest GitHub release.
To make one: `npm pack`, rename the file to `free-context.tgz`, and attach it to the release.
Without it, the scripts build from the release's source.

## Pull requests

One topic per pull request, with what changed and how you checked it. The CI runs by hand
(Actions tab, "Run workflow"), so say whether `npm run check` passed on your machine.

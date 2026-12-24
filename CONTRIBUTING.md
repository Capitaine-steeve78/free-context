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

## The official lists of skills

`assets/skill-repos.txt` holds the verified repositories, and `assets/skill-blocks.txt` the skills
turned off everywhere ([what they do](docs/skills.md)). Installations read them on `main` every hour:
a change takes effect as soon as it is merged, without a release. Only the owner of the project
decides what goes in them. After adding a repository, run `node scripts/skill-repos.mjs` to write its
GitHub number: a line without one is ignored.

A change to a skill of `assets/skills/` also reaches the installations from `main`, after three days.

## Publishing a release

Do not change the version number by hand, and do not create the release from GitHub's Releases
page: it would have no binaries. Instead:

1. For a version that brings something new (`vX.Y.0`), say what in `.github/RELEASE_NOTES.md`, under
   `# vX.Y.0 - Title`: the workflow stops without it. A patch does not need it.
2. **Actions > Release > Run workflow**: choose the branch (`main`) and give the version,
   `vX.Y.Z`. The workflow writes the number in a "Version X.Y.Z" commit on its own branch
   (`release/vX.Y.Z`), runs the CI, builds the binaries with it, signs a proof of where
   they come from (an attestation), and puts them in a **draft** release.
3. In **Releases**, open the draft, read its notes (that file, then the commits since the version
   before), then **Publish release**. GitHub creates the tag on that commit,
   so a tag's source carries its own number; the workflow then writes the number on `main` and
   deletes the branch.

Once published, the workflow also writes `docs/updates.json` on `main`: every Free-Context running
reads it and installs the version about an hour later. To withdraw a bad version, delete its release
within that hour. For a flaw that must be fixed everywhere at once, tick
**Critical security update** when running the workflow: it adds a line to the notes, which makes the
version install itself within 15 minutes (keep that line as it is). Once there are full releases,
publish such a fix as a full release: the `stable` channel does not get pre-releases.

To give up a draft, delete it: `main` has not changed, and the same number can be used again. To
try the build without publishing anything, run the workflow with a number such as `v0.0.1-test`,
then delete the draft and its `release/` branch. Do not delete the branch of a draft you still want
to publish. Nothing changes in a release once it is published, so the repository can use
[immutable releases](https://docs.github.com/en/code-security/concepts/supply-chain-security/immutable-releases).

A version to test is a plain version published as a pre-release (`v0.6.0`); its fixes go in the
next number (`v0.6.1`), and a version found good is then marked as a full release. No suffix such
as `-dev001`: GitHub lists those out of order. Updates take the highest version of the channel
(`prerelease`: pre-releases too; `stable`: full releases only, or the newest pre-release while
there is none). Only tags starting with `v` and a digit are versions: another release gets no
binaries and is never offered as an update.

## Pull requests

One topic per pull request, with what changed and how you checked it. The CI runs on each pull
request; run `npm run check` on your machine first.

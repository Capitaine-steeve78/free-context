<!--
🇫🇷 Version française : translation/fr/.github/RELEASE_NOTES.md
What the next version brings. The Release workflow (scripts/release-notes.mjs) puts it in the draft,
then adds by itself the commits, the link to every change and how to upgrade.
Needed for vX.Y.0. For a patch (v0.8.1), only if there is something to say.
The line "# vX.Y.Z - Title" gives the release its title. Its number must be the released one:
notes left from another version are never used.
Say what changes for the user, not how the code changed. Remove the sections left empty.
-->

# vX.Y.Z - The main changes in a few words

## What's new

- **Feature name.** What the user can do now, and where to find it.

## Faster and lighter

Measured on (machine):

| | Previous version | This version |
|---|---|---|
| What is measured | 0 ms | 0 ms |

Details in [BENCHMARKS.md](https://github.com/Capitaine-steeve78/free-context/blob/main/BENCHMARKS.md).

## Fixes

- What went wrong for the user, and what happens now.

## Release files

- Updates and install scripts no longer need the `.sha256` files: they check the SHA-256 GitHub computes itself. This is the last version that comes with them: v0.9.0 will not.
- Still on v0.5.2 or older? Those versions need the `.sha256` files to update themselves. Update before v0.9.0, or run the install script again later: it works from any version.

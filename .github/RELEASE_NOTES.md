<!--
🇫🇷 Version française : translation/fr/.github/RELEASE_NOTES.md
What the next version brings. The Release workflow (scripts/release-notes.mjs) puts it in the draft,
then adds by itself the commits, the link to every change and how to upgrade.
Needed for vX.Y.0. For a patch (v0.8.1), only if there is something to say.
The line "# vX.Y.Z - Title" gives the release its title. Its number must be the released one:
notes left from another version are never used.
Say what changes for the user, not how the code changed. Remove the sections left empty.
-->

# v0.9.0 - Go back to an earlier version, and a dev mode

## What's new

- **Earlier versions.** An update keeps the version it replaces, up to three. Settings > General > Updates goes back to one of them (admins only on a team server). The version you leave does not reinstall itself, and a version with a known critical security flaw is marked.
- **Dev mode.** To find a bug in Free-Context: Settings > General > Dev mode writes what it does in `debug.log`, in the data folder. Off by default, 10 MB at most, known shapes of secrets masked, and never sent to anyone.

## Changed

- Releases no longer have `.sha256` files. Updates and the install scripts check the SHA-256 that GitHub computes for each file.

The first version you can go back to will be this one, once a newer version replaces it.

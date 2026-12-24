<!--
🇫🇷 Version française : translation/fr/.github/RELEASE_NOTES.md
What the next version brings. The Release workflow (scripts/release-notes.mjs) puts it in the draft,
then adds by itself the commits, the link to every change and how to upgrade.
Needed for vX.Y.0. For a patch (v0.8.1), only if there is something to say.
The line "# vX.Y.Z - Title" gives the release its title. Its number must be the released one:
notes left from another version are never used.
Say what changes for the user, not how the code changed. Remove the sections left empty.
-->

# v0.8.2 - Updates and installs that no longer fail

## Fixes

- Installing or updating failed when the `GITHUB_TOKEN` variable held an expired or wrong token. Free-Context now does without it.
- With the dashboard opened before any other use of Free-Context, looking for updates failed.

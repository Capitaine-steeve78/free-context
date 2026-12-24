<!--
🇫🇷 Version française : translation/fr/.github/RELEASE_NOTES.md
What the next version brings. The Release workflow (scripts/release-notes.mjs) puts it in the draft,
then adds by itself the commits, the link to every change and how to upgrade.
Needed for vX.Y.0. For a patch (v0.8.1), only if there is something to say.
The line "# vX.Y.Z - Title" gives the release its title. Its number must be the released one:
notes left from another version are never used.
Say what changes for the user, not how the code changed. Remove the sections left empty.
-->

# v0.9.1 - An About panel, and nicer menus

## What's new

- **About.** At the bottom of Settings > General: the version, how it was installed, the update channel, the system, the folders, and links to the source code, the release notes and the page to report a problem. On a team server, only admins see the server's.

## Changed

- The dashboard's dropdown menus now have its style. A browser that cannot draw them keeps its own.

## Fixes

- Code tab: with no indexed project, an empty menu and a search that could find nothing were shown. One sentence now says how to get a first project.

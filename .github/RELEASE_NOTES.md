<!--
🇫🇷 Version française : translation/fr/.github/RELEASE_NOTES.md
What the next version brings. The Release workflow (scripts/release-notes.mjs) puts it in the draft,
then adds by itself the commits, the link to every change and how to upgrade.
Needed for vX.Y.0. For a patch (v0.8.1), only if there is something to say.
The line "# vX.Y.Z - Title" gives the release its title. Its number must be the released one:
notes left from another version are never used.
Say what changes for the user, not how the code changed. Remove the sections left empty.
-->

# v0.9.3 - A dashboard that follows updates

## New

- **The dashboard restarts by itself.** After an update, or a return to an earlier version, a running dashboard goes on with the new version and the open page reloads: same tab, still signed in. A text you are writing is not lost: the page waits until it is saved. On a light client, the page also reloads when the team server restarts.
- **A clearer Skills page.** The list first, then one skill at a time: when to use it, its instructions and its files, saved with one button. The empty page explains what a skill is.
- **Import a skill from a `.zip`**, instead of a folder. You see everything before it is saved.

Your agent still has to be restarted by you. For this update only, restart the dashboard by hand too: v0.9.2 does not know how to do it.

<!--
🇫🇷 Version française : translation/fr/.github/RELEASE_NOTES.md
What the next version brings. The Release workflow (scripts/release-notes.mjs) puts it in the draft,
then adds by itself the commits, the link to every change and how to upgrade.
Needed for vX.Y.0. For a patch (v0.8.1), only if there is something to say.
The line "# vX.Y.Z - Title" gives the release its title. Its number must be the released one:
notes left from another version are never used.
Say what changes for the user, not how the code changed. Remove the sections left empty.
-->

# v0.9.6 - PowerShell commands handled like Bash ones

**On Windows, run `free-context install` once after this update, then restart Claude Code.** Updates do not touch your agent's settings, and this version needs a new one there.

## Fixes

- **PowerShell in Claude Code.** Free-Context now handles the commands Claude Code runs with PowerShell, its main shell on Windows, as it does with Bash: past 10 KB, the whole output goes to the index and the agent only sees the useful part.
- **Confirmations inside the dashboard.** Going back to an earlier version, deleting a note or a skill, and every other question now open in a popup of the page, not in the browser's own window.
- **Update settings.** Running the install script again no longer turns automatic updates back on, and `free-context update auto off` no longer changes the update channel. If you had turned automatic updates off, check with `free-context update auto off` after this update.

A running dashboard restarts by itself.

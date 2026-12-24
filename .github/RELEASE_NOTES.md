<!--
🇫🇷 Version française : translation/fr/.github/RELEASE_NOTES.md
What the next version brings. The Release workflow (scripts/release-notes.mjs) puts it in the draft,
then adds by itself the commits, the link to every change and how to upgrade.
Needed for vX.Y.0. For a patch (v0.8.1), only if there is something to say.
The line "# vX.Y.Z - Title" gives the release its title. Its number must be the released one:
notes left from another version are never used.
Say what changes for the user, not how the code changed. Remove the sections left empty.
-->

# v0.9.5 - Skills that stay up to date

## New

- **A marketplace of skills.** In the Skills tab, follow any public GitHub repository (`github:owner/repo`), see its skills, read one and install it. No need to visit the repositories every day any more: Free-Context looks for new versions every six hours and shows what changes, line by line.
- **Verified repositories update by themselves.** Free-Context has its own list, and you can mark a repository as verified on your installation. Its new versions then install themselves after three days. They wait for your agreement if they bring a script, a site, a package or hidden characters, or if you changed the skill. For the other repositories, updates always wait for you, unless you choose otherwise.
- **Going back.** The last three versions of each skill are kept.
- **Three skills given with Free-Context**: `review-changes`, `find-the-cause` and `write-a-skill`. After this update they are there but off: turn on those you want in the Skills tab. They are on in a new installation.

On a team server, admins manage the marketplace for everyone. A skill gives orders to your agent: verify only the repositories of people you trust. [How it works](https://github.com/Capitaine-steeve78/free-context/blob/main/docs/skills.md).

Restart your agent after the update. A running dashboard restarts by itself.

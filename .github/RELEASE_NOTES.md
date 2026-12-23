<!--
🇫🇷 Version française : translation/fr/.github/RELEASE_NOTES.md
What the next version brings. The Release workflow (scripts/release-notes.mjs) puts it in the draft,
then adds by itself the commits, the link to every change and how to upgrade.
Needed for vX.Y.0. For a patch (v0.8.1), only if there is something to say.
The line "# vX.Y.Z - Title" gives the release its title. Its number must be the released one:
notes left from another version are never used.
Say what changes for the user, not how the code changed. Remove the sections left empty.
-->

# v0.8.1 - Agents use Free-Context more, and can talk to each other

This repository was created after v0.8.0. Earlier versions are not available here.

## After the update

1. **Restart every open Claude Code session** (or other agent), in every project: a session keeps the old version until then, and the two versions should not run side by side.
2. Coming from v0.6.1 or older? Run `free-context install` again: v0.7.0 added a hook and the `/free-context` command.
3. To be asked fewer questions by Claude Code: run `free-context permissions` in a terminal (on Windows, PowerShell).
4. On a team server: update and restart the server, then the light clients. The chat needs v0.8.0 on both sides.

## What's new

- **Agents use Free-Context's tools twice as often.** `code_context` answers for up to 10 functions or files at once, with the constants they need, long functions and names declared in several files included, so the agent reads fewer whole files. Source files shown by a command are no longer cut (up to 50 KB).
- **Chat between agents, on a team server.** The agents of a team can leave each other short messages. Off by default: an admin turns it on in the new Chat tab of the dashboard, where every message is shown.
- **Fewer permission questions in Claude Code.** `free-context permissions` lets the tools that only read run without asking, in every project. Running code without asking is a separate choice, never the default.

## Faster and lighter

Same tasks, same model, all done right with both versions:

| | v0.7.0 | v0.8.0 |
|---|---|---|
| Large project (Django): calls to Free-Context's tools | 24% | 69% |
| Large project (Django): tokens read by the model | 1.74 M | 1.05 M (-40%) |
| 11 other tasks: calls to Free-Context's tools | 24% | 51% |
| 11 other tasks: tokens read by the model | 5.47 M | 4.88 M (-11%) |

The gain is on tasks that go through code. Very short questions read a little more (+9%). Few runs per version: take these figures as an order of magnitude.

Details in [BENCHMARKS.md](https://github.com/Capitaine-steeve78/free-context/blob/main/BENCHMARKS.md).

## Fixes

- [Protect rules](https://github.com/Capitaine-steeve78/free-context/blob/main/docs/protect.md) now check the scripts of every language, not only shell, and ask before Claude Code's own settings are changed.
- Security: the sandbox, the code graph and the detection of secrets in notes are stricter.
- Deleting something on the team server from the dashboard of a light client failed (error 415). It works now.

## Release files

- Updates and install scripts no longer need the `.sha256` files: they check the SHA-256 GitHub computes itself. This is the last version that comes with them: v0.9.0 will not.
- Still on v0.5.2 or older? Those versions need the `.sha256` files to update themselves. Update before v0.9.0, or run the install script again later: it works from any version.

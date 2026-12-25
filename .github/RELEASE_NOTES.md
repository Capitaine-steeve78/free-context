<!--
🇫🇷 Version française : translation/fr/.github/RELEASE_NOTES.md
What the next version brings. The Release workflow (scripts/release-notes.mjs) puts it in the draft,
then adds by itself the commits, the link to every change and how to upgrade.
Needed for vX.Y.0. For a patch (v0.8.1), only if there is something to say.
The line "# vX.Y.Z - Title" gives the release its title. Its number must be the released one:
notes left from another version are never used.
Say what changes for the user, not how the code changed. Remove the sections left empty.
-->

# v0.9.7 - Hooks that follow the updates

## New

- **The settings in a terminal.** `free-context config` shows the dashboard's Settings tab without a browser, handy on a server reached by SSH: same groups, same help, same checks, in English or French. See [the settings in a terminal](https://github.com/Capitaine-steeve78/free-context/blob/main/docs/dashboard.md#the-settings-in-a-terminal).
- **A Journal tab in the dashboard.** It shows what the Protect rules did: each action blocked, sent to you for confirmation or, in audit mode, only noted. A cloud thread can leave its journal in the files of your Claude project, for you to import here. See [the journal](https://github.com/Capitaine-steeve78/free-context/blob/main/docs/protect.md#the-journal).
- **A cursor in the popups.** The titles of the dashboard's popups end with a blinking `_`, like a terminal. It stays still if your system asks for less motion.
- **A more formal French.** The French texts of the dashboard and the French documentation now say "vous" everywhere. The English texts do not change.
- **Installs that show they are working.** `install.sh`, `install.ps1` and the download of the search model (`free-context embeddings`) now show a progress bar in a terminal. When it is built from source, the seconds go by instead. Scripts and logs see no change.
- **`free-context` works right after the install on Linux and macOS.** The script adds it to your PATH by itself (bash, zsh, fish), and `free-context uninstall` takes the line out. For a team server run as a service, `free-context` now works for every user of the machine who may use `sudo`, and acts on the server's own data: run the install script again to get it.
- **Uninstall asks what to delete.** `free-context uninstall` now removes the program too, and first asks whether to keep your data (default) or to delete everything. Removing a team server's service asks the same. Without a terminal, no data is deleted. See [Uninstall](https://github.com/Capitaine-steeve78/free-context/blob/main/docs/install.md#uninstall).
- **The bar of the menu slides.** On a computer, the bar beside the current tab slides to the one you choose, unless your system asks for less motion.

## Fixes

- **"Allow remote access" in the dashboard.** The box now shows when nothing was ever chosen, and your answer is saved either way. After the update, check that it says what you want.
- **The model of the "$ saved" card is kept.** In the model prices, choosing a model whose price you had not changed was forgotten once saved, and changing another price could replace the model chosen.
- **Hooks up to date after an update.** An update did not touch your agent's settings, so old hooks stayed until you ran `free-context install` again, and some tools escaped the Protect rules. Free-Context now brings its hooks in Claude Code up to date by itself, the first time it starts after an update. Your other hooks are left alone, and nothing is added where you removed them all.
- **Shortened outputs always within reach.** In a session that has the hooks but not the MCP tools, such as a cloud thread of a Claude project, the agent was sent to a tool it did not have and could not read the middle of a long output. It is now also given a shell command, `free-context search`, that finds it.
- **Windows without Git.** When Git for Windows is not installed, Claude Code could not start any Free-Context hook: outputs were not shortened and the Protect rules were not applied. The hooks now work there too. They need Claude Code 2.1.139 or newer.

After this update, open Claude Code once, then restart it: the new hooks are then in place. A running dashboard restarts by itself.

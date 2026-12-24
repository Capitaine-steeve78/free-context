<!--
🇫🇷 Version française : translation/fr/.github/RELEASE_NOTES.md
What the next version brings. The Release workflow (scripts/release-notes.mjs) puts it in the draft,
then adds by itself the commits, the link to every change and how to upgrade.
Needed for vX.Y.0. For a patch (v0.8.1), only if there is something to say.
The line "# vX.Y.Z - Title" gives the release its title. Its number must be the released one:
notes left from another version are never used.
Say what changes for the user, not how the code changed. Remove the sections left empty.
-->

# v0.9.4 - Savings you can trust

## New

- **Honest savings figures.** The percentage on the Home tab was only about the outputs that went through Free-Context, but looked like a share of the whole context, and it was too high. It now says what it is a share of. It no longer counts outputs that Claude Code shortens by itself (30,000 characters or more), nor the HTML around web pages, and it takes off what searches read back. Expect lower numbers than before, for past days too.
- **The share of your whole context.** The Context tab estimates how much of your latest Claude Code sessions Free-Context spared, less what its own tools and searches cost. It can be negative.
- **Empty tabs explain themselves.** An empty tab (Charts, Memory, Code, Chat) shows a popup over a blurred, made-up example that says how to fill it. Activity is now called Home, and hides its parts without data.

## Fixed

- Shell outputs of 30,000 characters or more are now indexed whole, up to 20 MB (2 MB from a light client). Only their start was, although the agent was told that all of it could be searched.

Restart your agent after the update. From v0.9.3, a running dashboard restarts by itself.

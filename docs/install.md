🇫🇷 [Version française](../translation/fr/docs/install.md)

# What the install changes

For Claude Code, `install` declares the MCP server (via `claude mcp add`) and adds hooks (`PreToolUse`,
`PostToolUse`, `UserPromptSubmit`, `PreCompact`, `SessionStart`) to `~/.claude/settings.json`; your other
hooks are left alone. A copy of the original is kept in `settings.json.free-context.bak`.
The hook blocks full reads of a file larger than 50 KB (Read tool, `cat`, `type`,
`Get-Content`) and suggests the agent use `ctx_index` then `ctx_search` instead. When a Bash
command prints more than 10 KB, the whole output goes to the index for 24 hours and the agent
only sees its start, its end, the lines that look like problems, and the name to search it with
(`ctx_search` with `source`). The bytes kept out are counted in the stats as "Bash (hook)".

Other hooks record the session (user requests, modified files, commands run). When Claude Code
compacts its context, it is told what its summary must keep (your goal, decisions and rules, what is
done and checked, the next step), then a "Session Guide" (at most 6,000 characters) is re-injected:
your first and latest requests, the long outputs still searchable, the files changed, the commands
run. This log stays local and is erased after 7 days.

At each step the model reads the whole session again, so a long session costs far more than any
command output. When yours passes 120,000 tokens, Free-Context tells you, not the agent, that it is
a good time for `/compact`: once, then once for each 120,000 more. The size comes from the last answer
recorded in Claude Code's transcript, on your machine; only that number goes to a team server. Change
or turn off this advice in the dashboard (Settings, "Heavy sessions") or in `session.json`:
`{ "alertTokens": 0 }`. Free-Context never compacts for you: to have Claude Code do it earlier by
itself, see its own `autoCompactWindow` setting.

Agents, subagents included, get a short text that says when Free-Context's tools beat their usual
ones, and `ctx_execute` and `code_context` are described from the start: Claude Code only shows the
names of the other [tools](tools.md) until they are needed. This costs about 550 tokens per session.
Nothing is blocked: the agent still chooses.

If you installed an earlier version, run `free-context install` again to add the `PreCompact` hook.

## As a Claude Code plugin

With the `free-context` binary already on your PATH, you can plug it in as a plugin instead of
running `free-context install`:

```
/plugin marketplace add Capitaine-steeve78/free-context
/plugin install free-context@free-context
```

Use one of the two, not both, or every hook runs twice. `free-context doctor` only checks what
`free-context install` writes, not the plugin.

## Updates

While it runs, the standalone binary reads every five minutes one small public file of the repository,
[`docs/updates.json`](updates.json): the newest version of each channel, and the oldest one without a
known critical flaw. Nothing about you or your machine is sent. Then:

- a **critical security update** is installed at once, so within 15 minutes of its release;
- **another version** is installed about an hour after its release: a bad one can be withdrawn
  before that.

A machine that was off or offline catches up when it is back. What is installed is always the official
release of your channel, checked by its SHA-256. The running program keeps the old version until your
agent restarts; for a critical update, the agent and the dashboard say so.

`free-context update` updates now, `--check` only looks. `free-context update auto off` stops the
automatic installs: a critical update is then only announced.

## The /free-context command in Claude Code

`free-context install` also adds a `/free-context` command to Claude Code (in
`~/.claude/skills/free-context/`, or the project's `.claude/` with `--scope project`), and
`free-context uninstall` removes it. A file of yours with the same name is never replaced nor removed.

| Command                          | What it does                                                      |
| -------------------------------- | ----------------------------------------------------------------- |
| `/free-context status`           | What Free-Context saved in this session.                          |
| `/free-context doctor`           | Checks the installation.                                          |
| `/free-context update`           | Installs the newest version. On a team server: admins only.       |
| `/free-context dashboard`        | Opens the dashboard, in the background: the session goes on.      |
| `/free-context search <words>`   | Searches what Free-Context indexed.                               |

With no word, or another word, it lists these commands. Only you can start it: the agent never runs
it on its own. Each command calls a Free-Context tool, so it works the same on Windows and on a light
client. What you type after it is never run by a shell: it is only a search query.

The plugin brings the same command. Claude Code then names it after the plugin,
`/free-context:free-context`, and `/free-context` works too as long as no other command has that
name. With the plugin, do not also run `free-context install`, as said above: you would have the
command twice.

## Build from source

The install script builds the main branch, or a version of your choice, with Node.js 24 or newer:

```sh
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | FREE_CONTEXT_CHANNEL=v0.6.1 sh
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.ps1))) -Channel v0.6.1
```

It replaces the standalone binary, and never updates itself: the dashboard shows the tag or commit it
was built from and says when there is a newer version. Run the script again to change version, or to
go back to the binary.

To build the binary yourself: `npm run build:binary` (Node 25.5 or newer) writes it to `build/`.
Code run with `ctx_execute` in JavaScript or TypeScript still needs Node.js on the machine.

From v0.7.0, a tag's source carries its own version number. Older tags carry the previous one (the
`v0.5.1` tag says 0.5.0): set it before building.

```
git checkout v0.5.1
node scripts/set-version.mjs v0.5.1
npm run build:binary
```

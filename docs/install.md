🇫🇷 [Version française](../translation/fr/docs/install.md)

# What the install changes

For Claude Code, `install` declares the MCP server (via `claude mcp add`) and adds hooks
(`PreToolUse`, `PostToolUse`, `UserPromptSubmit`, `PreCompact`, `SessionStart`) to
`~/.claude/settings.json`; your other hooks are left alone. A copy of the original is kept in
`settings.json.free-context.bak`. The hook blocks full reads of a file larger than 50 KB (Read tool,
`cat`, `type`, `Get-Content`) and suggests the agent use `ctx_index` then `ctx_search` instead. When
a Bash or PowerShell command prints more than 10 KB, the whole output goes to the index for 24 hours and the agent
only sees its start, its end, the lines that look like problems, and the name to search it with
(`ctx_search` with `source`, or `free-context search` in the shell when the session has the hooks but
not the MCP tools, as in the cloud threads of a Claude project). The bytes kept out are counted in the stats as "Bash (hook)". Past 2
MB, the agent gets its answer at once and the output can be searched a few seconds later. A command
that only shows source files (`cat`, `sed -n`, `Get-Content`…, not a `.log` or `.csv`) keeps its output up to 50 KB,
like a file read: cut, the agent would read the same files again.

Other hooks record the session (user requests, modified files, commands run). When Claude Code
compacts its context, it is told what its summary must keep (your goal, decisions and rules, what is
done and checked, the next step), then a "Session Guide" (at most 6,000 characters) is re-injected:
your first and latest requests, the long outputs still searchable, the files changed, the commands
run. This log is erased after 7 days. It stays on your machine, or on the team server for a [light
client](team-server.md).

At each step the model reads the whole session again, so a long session costs far more than any
command output. When yours passes 120,000 tokens, Free-Context tells you, not the agent, that it is
a good time for `/compact`: once, then once for each 120,000 more. The size comes from the last
answer
recorded in Claude Code's transcript, on your machine; only that number goes to a team server.
Change
or turn off this advice in the dashboard (Settings, "Heavy sessions") or in `session.json`:
`{ "alertTokens": 0 }`. Free-Context never compacts for you: to have Claude Code do it earlier by
itself, see its own `autoCompactWindow` setting.

Agents, subagents included, get a short text that says when Free-Context's tools beat their usual
ones, and `ctx_execute` and `code_context` are described from the start: Claude Code only shows the
names of the other [tools](tools.md) until they are needed. This adds about 550 tokens to each
request sent to the model. Nothing is blocked: the agent still chooses.

A hook that fails never blocks the agent: it goes on, and the error is written to `hook-errors.log`
in the data folder.

**After an update**, the hooks follow the new version by themselves the first time your agent starts
Free-Context: restart it. Only the hooks `install` added for you (`--scope user`) are changed, once per
version; one you take out stays out until the next version.

The hooks need Claude Code 2.1.139 or newer. Updating from v0.6.1 or older? Run `free-context install`
once more to add the `/free-context` command.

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

While it runs, the standalone binary reads every five minutes one small public file of the
repository,
[`docs/updates.json`](updates.json): the newest version of each channel, and the oldest one without
a
known critical flaw. Nothing about you or your machine is sent. Then:

- a **critical security update** is installed at once, so within 15 minutes of its release;
- **another version** is installed about an hour after its release: a bad one can be withdrawn
  before that.

A machine that was off or offline catches up when it is back. Once a day the binary also asks GitHub
directly, in case that file cannot be read. What is installed is always the official release of your
channel, checked by its SHA-256. The running program keeps the old version until your agent
restarts (a dashboard [restarts by itself](dashboard.md)); for a critical update, the agent and the
dashboard say so.

`free-context update` updates now, `--check` only looks. `free-context update auto off` stops the
automatic installs: a critical update is then only announced.

### Going back to an earlier version

An update keeps the binary it replaces, up to three of them (about 50 MB each, compressed), in the
`versions` folder of the [data folder](dashboard.md#where-the-data-is). To go back to one: dashboard,
Settings > General > Updates > Earlier versions, then restart your agent. On a team server, only an
admin can, for the server. Good to know:

- your data stays as it is;
- the version you leave does not come back by itself: only a newer one installs itself. "Update now"
  or `free-context update` still installs it. So a critical flaw fixed in the version you left is only
  announced: update when you are told;
- a version with a known critical security flaw is marked, and asks you to confirm;
- the first version kept is the first one replaced by v0.9.0 or newer. The install scripts replace the
  binary without keeping it.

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
it on its own. Each command calls a Free-Context tool, so it works the same on Windows and on a
light
client. What you type after it is never run by a shell: it is only a search query.

The plugin brings the same command. Claude Code then names it after the plugin,
`/free-context:free-context`, and `/free-context` works too as long as no other command has that
name. With the plugin, do not also run `free-context install`, as said above: you would have the
command twice.

## Stop Claude Code asking for each tool

"Always allow" in Claude Code covers one tool in one project, so the question comes back in the next
project. To answer once for all of them:

```sh
free-context permissions        # asks which tools; or give ask, read or run
```

| Choice | Claude Code no longer asks for |
| ------ | ------------------------------ |
| `ask`  | nothing: it asks each time (default; also takes back an earlier choice). |
| `read` | the tools that only read: `code_*`, `ctx_search`, `ctx_stats`, `ctx_doctor`, `memory_search`, `memory_list`, `skill_list`, `skill_read`. |
| `run`  | those, plus `ctx_execute` and `ctx_batch_execute`: the agent then runs code without your approval. |

Only you can allow more: the command refuses `read` and `run` outside a terminal. `run` is meant for
a machine that isolates every script (macOS, or Linux with bubblewrap). On Windows, or on Linux
without bubblewrap, a script can do what you can do, such as allowing itself more: the command says so
and asks a second time.

Updates, the chat, saving or deleting notes, indexing and web pages still ask, and your own `deny`
and `ask` rules in Claude Code still apply. The [Protect rules](protect.md) still check each script,
but a script can hide from them what it does: with `run`, a file of the project such as `.env` can be
read without your being asked. The choice is written
in `~/.claude/settings.json`, whatever the project. `free-context install` offers it too, and
`free-context uninstall` removes it.

## Uninstall

```sh
free-context uninstall
```

It first asks what to remove, and does nothing until you answer:

1. **Free-Context only** (default): it is unplugged from your agents and the program is deleted. Your
   data stays in the [data folder](dashboard.md#where-the-data-is), and a later install finds it again.
2. **Everything**: the data folder too, with the index, memory notes, skills, statistics, settings and
   team accounts. This cannot be undone, so you must type `yes` to confirm. Close your agents and the
   dashboard first: on Windows, a file in use cannot be deleted.

If you change your mind, nothing is removed. What is in your projects (`.free-context/`) always stays,
and so does the data of a team server you were connected to.

To go from a light client back to this machine only, keep the program:
`free-context uninstall --agent claude-code`, then `free-context install`.

With `--agent <id>` or `--scope project`, it only unplugs Free-Context from that agent or that project.
Without a terminal (a script, an agent), it only unplugs it from your agents: neither the program nor
your data is deleted. A program built from source is removed with `npm uninstall -g free-context`, which the
command reminds you of. A team server that runs as a service has [its own
command](team-server.md).

## Build from source

The install script builds the main branch, or a version of your choice, with Node.js 24 or newer:

```sh
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | FREE_CONTEXT_CHANNEL=v0.8.1 sh
```

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.ps1))) -Channel v0.8.1
```

It replaces the standalone binary, and never updates itself: the dashboard shows the tag or commit
it
was built from and says when there is a newer version. Run the script again to change version, or to
go back to the binary.

To build the binary yourself: `npm run build:binary` (Node 25.5 or newer) writes it to `build/`.
Code run with `ctx_execute` in JavaScript or TypeScript still needs Node.js on the machine.

```
git checkout v0.8.1
npm run build:binary
```

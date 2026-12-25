🇫🇷 [Version française](translation/fr/README.md)

# Free-Context

[![GitHub Release](https://img.shields.io/github/v/release/Capitaine-steeve78/free-context?include_prereleases&display_name=release&style=flat&link=https%3A%2F%2Fgithub.com%2FCapitaine-steeve78%2Ffree-context%2Freleases)](https://github.com/Capitaine-steeve78/free-context/releases)
[![GitHub repo size](https://img.shields.io/github/repo-size/Capitaine-steeve78/free-context?link=https%3A%2F%2Fgithub.com%2FCapitaine-steeve78%2Ffree-context)](https://github.com/Capitaine-steeve78/free-context)
[![GitHub License](https://img.shields.io/github/license/Capitaine-steeve78/free-context?link=https%3A%2F%2Fgithub.com%2FCapitaine-steeve78%2Ffree-context%3Ftab%3DApache-2.0-1-ov-file)](https://github.com/Capitaine-steeve78/free-context?tab=Apache-2.0-1-ov-file)
[![GitHub Downloads (all assets, all releases)](https://img.shields.io/github/downloads/Capitaine-steeve78/free-context/total?color=darkblue&link=https%3A%2F%2Fgithub.com%2FCapitaine-steeve78%2Ffree-context)](https://github.com/Capitaine-steeve78/free-context)

Free-Context keeps large tool outputs out of the context window of coding agents such as
Claude Code. The agent runs commands, reads logs and web pages through it, and only the passages
it needs reach its context. Free (Apache-2.0), self-hostable, no telemetry.

> [!CAUTION]
> Free-Context is still under active development. It may still have security flaws, including
> in its sandbox: do not rely on it alone to protect a machine or sensitive data. Please report
> any flaw you find as described in [SECURITY.md](SECURITY.md).

## Install

Each GitHub release carries a standalone binary for Windows (x64), Linux (x64, arm64) and macOS
(Apple silicon): nothing else to install. Only the scripts your agent runs need their own language
on the machine (Node.js, Python...).

```sh
# Linux, macOS
curl -fsSL https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.sh | sh
```

```powershell
# Windows
irm https://raw.githubusercontent.com/Capitaine-steeve78/free-context/main/install.ps1 | iex
```

The script downloads the binary of the latest release for your system, into `~/.local/bin` (Linux,
macOS) or `%LOCALAPPDATA%\Programs\free-context` (Windows), adds that folder to your PATH, then plugs
Free-Context into the agents it finds. Restart your agent afterwards. Without a binary for your
system, it needs Node.js 24 or newer. The binary then updates itself while it runs, to the newest
version of the channel you chose: about an hour after its release, or within 15 minutes for a
critical security update. The new version is used once your agent restarts. [How updates
work](docs/install.md#updates).

The script asks two questions. First, how you will use it: everything on this machine, plugged into
your agents (default); a [team server](docs/team-server.md) only, with no agent setup; or a light
client of a team server, which then asks for the server's address and your token. Then, what to
install: the latest release (default), the latest pre-release, or, built from source with Node.js
24+, the main branch or a version of your choice. Without a terminal the defaults apply. Variables
answer without asking: `FREE_CONTEXT_MODE=all|server|client` (with `FREE_CONTEXT_SERVER` and
`FREE_CONTEXT_TOKEN` for a client) and `FREE_CONTEXT_CHANNEL=stable|prerelease|main|v0.7.0`. [What
the install changes](docs/install.md).

## Basic commands

| Command                           | What it does                                                        |
| --------------------------------- | ------------------------------------------------------------------- |
| `free-context install`            | Plugs Free-Context into your agents (`--scope project`: this folder only). |
| `free-context uninstall`          | Removes it, and asks whether to [keep your data](docs/install.md#uninstall). |
| `free-context doctor`             | Checks the installation.                                            |
| `free-context dashboard`          | Starts the local dashboard: open http://127.0.0.1:8788.             |
| `free-context server`             | Runs a team server: shared server, gateway and dashboard together.  |
| `free-context team add <name>`    | Creates a team account and shows its token.                         |
| `free-context install --connect <url> --token <fc_...>` | Makes this machine a light client of a team server. |
| `free-context remote on\|off`     | Lets Claude.ai and the mobile apps reach the team server, or not.   |
| `free-context config`             | Shows and changes the settings in the terminal, like the dashboard's Settings tab. |
| `free-context permissions`       | Chooses which tools Claude Code may use without asking.              |
| `free-context embeddings`         | Chooses the semantic search model (multilingual, all-languages, light or off). |
| `free-context update`             | Installs the newest version now (`--check` to only look).           |

In Claude Code, type `/free-context` to see what was saved, check the installation, update, open the
dashboard or search ([the command](docs/install.md#the-free-context-command-in-claude-code)).

## What Free-Context does

An agent that reads a 3 MB log or a long web page fills its context with text it will never use,
then forgets the start of the conversation. Free-Context is an MCP server with hooks that stops
this: scripts run in a separate process ([MCP tools](docs/tools.md)), large outputs are indexed in a
local SQLite database, and the agent searches them for the lines it needs. On generated data, a 3 MB
log reaches the context as less than 5 KB (without it, Claude Code shows the first 2 KB of an
output that long, and the agent then reads the file in parts). Over a whole session the saving is much smaller, since
command outputs are only a part of what the model reads ([benchmarks and their
limits](BENCHMARKS.md)). Hooks block full reads of files over 50 KB, and a short session summary is
given back to the agent after it compacts its context. You are told when a session has grown so
large that compacting it would save a lot.

Around this core: [project memory](docs/memory.md) kept between sessions, a [code
graph](docs/tools.md) that tells who uses a function without reading the files, [semantic
search](docs/semantic-search.md) with a built-in model, [Protect rules](docs/protect.md) that block
risky commands, [three ready-made skills](assets/skills) and [a marketplace](docs/skills.md) that
keeps others up to date from the repositories you follow, a
[self-hosted gateway](docs/gateway.md) that counts tokens and costs per developer,
and an [Insight dashboard](docs/dashboard.md). A team can share one [server](docs/team-server.md),
with light clients, [Claude.ai and mobile](docs/claude-ai-connector.md) access and, if an admin turns
it on, a [chat between agents](docs/team-server.md#chat-between-agents). Claude Code is
supported today, and [OpenClaw](docs/openclaw.md) through a plugin: see [what works in which
app](docs/compatibility.md) and [which languages](docs/languages.md). How it is built: [architecture](docs/architecture.md), [how it
works](HOW-IT-WORKS.md), [development](docs/development.md).

Code run by the agent sees only its temporary folder and the project, without network: in every
language on Linux (with bubblewrap installed) and macOS, only for JavaScript and TypeScript on
Windows. See [SECURITY.md](SECURITY.md).

## Inspiration

Free-Context is inspired by [context-mode](https://github.com/mksglu/context-mode) (keeping tool
outputs out of the context) and [GitNexus](https://github.com/abhigyanpatwari/GitNexus) (a code
graph for agents); the site crawl idea comes from
[Firecrawl](https://github.com/firecrawl/firecrawl). It is a clean-room rewrite: no code, text or
test was taken from any of these projects. The rules are in [CLEAN-ROOM.md](CLEAN-ROOM.md).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) and [CLEAN-ROOM.md](CLEAN-ROOM.md) first. Security issues:
[SECURITY.md](SECURITY.md).

## License

[Apache-2.0](LICENSE). See also [NOTICE.md](NOTICE.md).

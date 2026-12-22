🇫🇷 [Version française](../translation/fr/docs/install.md)

# What the install changes

For Claude Code, `install` declares the MCP server (via `claude mcp add`) and adds hooks (`PreToolUse`,
`PostToolUse`, `UserPromptSubmit`, `SessionStart`) to `~/.claude/settings.json`; your other
hooks are left alone. A copy of the original is kept in `settings.json.free-context.bak`.
The hook blocks full reads of a file larger than 50 KB (Read tool, `cat`, `type`,
`Get-Content`) and suggests the agent use `ctx_index` then `ctx_search` instead. When a Bash
command prints more than 10 KB, the whole output goes to the index for 24 hours and the agent
only sees its start, its end, the lines that look like problems, and the name to search it with
(`ctx_search` with `source`). The bytes kept out are counted in the stats as "Bash (hook)".

Other hooks record the session (user requests, modified files, commands run). When Claude Code
compacts its context, a short "Session Guide" is re-injected so it can resume without losing the
thread. This log stays local and is erased after 7 days.

## As a Claude Code plugin

With the `free-context` binary already on your PATH, you can plug it in as a plugin instead of
running `free-context install`:

```
/plugin marketplace add Capitaine-steeve78/free-context
/plugin install free-context@free-context
```

Use one of the two, not both, or every hook runs twice. `free-context doctor` only checks what
`free-context install` writes, not the plugin.

## Build from source

To build the binary yourself: `npm run build:binary` (Node 25.5 or newer) writes it to `build/`.
Code run with `ctx_execute` in JavaScript or TypeScript still needs Node.js on the machine.

The version number is written by the release workflow after the release is published: the source
of a tag still carries the previous number (the `v0.5.1` tag says 0.5.0), while the release's
binaries have the right one. To build a tag with its own number, set it before building:

```
git checkout v0.5.1
node scripts/set-version.mjs v0.5.1
npm run build:binary
```

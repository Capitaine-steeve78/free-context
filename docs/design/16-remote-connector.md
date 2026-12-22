🇫🇷 [Version française](../../translation/fr/docs/design/16-remote-connector.md)

# Idea 16: remote connector and skills

This is the design. It is done; how to use it is in [the connector page](../claude-ai-connector.md).

## Goal
Let the shared server be used as a remote MCP connector from Claude.ai and the mobile app,
and serve team skills to agents.

## Decision: default state of remote access
- Local server (same machine as the client): remote access is **disabled** by default.
- Server installed as "server only": remote access is **enabled** by default.
- Either way it can be changed in the dashboard (Settings) and on the command line.

## What exists
The shared server already speaks MCP over Streamable HTTP on `/mcp`, with a team token sent as
`Authorization: Bearer`.

## What is missing
1. Public HTTPS URL: a reverse proxy or tunnel in front of the server (documented; since then the
   server also takes a certificate itself).
2. Authentication: to verify against the current Claude docs before coding. Custom connectors
   may not send a fixed Bearer token. Options: a small OAuth flow using the dashboard admin
   account (preferred), or a secret URL without authentication (simpler, weaker).
3. Server-side tools only: index search, web fetch, team memory, skills, and the code graph
   (idea 15). Command execution stays reserved to the local client (Claude Code).

## Step 1: done
Checked in the current Claude docs (claude.com/docs/connectors/building/authentication): a
custom connector can send a fixed header ("API key" sign-in), so the existing team token works
as `Authorization: Bearer fc_...` without OAuth. OAuth stays an option for later, to tell team
members apart behind one connector. The remote access switch is `remote.json`
(`free-context remote on|off`, dashboard settings), read at each request; the light client
(header `x-free-context-client: thin`) is always served.

## Skills
- Claude Code: `install` writes `SKILL.md` files into `.claude/skills/` (loaded on demand, low
  context cost). Hooks can add a skill to the context only when the task matches (index search).
- Other agents: a block in the agent's instructions file (`AGENTS.md`...) through the adapters.
- Claude.ai and mobile: skills exposed as MCP tools or prompts, used on demand (no automatic
  injection, there are no hooks).
- The team keeps its skills on the shared server; the dashboard lists, enables and edits them.

## Step 2: done
Skills are stored in the server's data folder as `skills/<name>/SKILL.md` (front matter with
`name` and `description`), checked before saving (name format, description, size, no secret).
`skills.json` lists the disabled ones. Every MCP server, local or shared, offers `skill_list` and
`skill_read`; the description of `skill_read` already names the enabled skills. The dashboard
has a Skills tab. Writing them into `.claude/skills/` for Claude Code comes next.

## Limits
On mobile the context comes from the conversation, so the gain is search and memory, not
automatic compression of command output. Not tested with the real Claude.ai.

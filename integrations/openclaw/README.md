# Free-Context for OpenClaw

> **Status: untested against a real OpenClaw.** Written from OpenClaw's public plugin
> documentation ([hooks](https://docs.openclaw.ai/plugins/hooks), [tools](https://docs.openclaw.ai/tools)).
> The parameter names of the `read`, `write` and `edit` tools are not documented there: the
> plugin assumes `path`. Please report what you see.

This plugin forwards OpenClaw hooks to the Free-Context CLI, so OpenClaw gets the same protections
as Claude Code:

| OpenClaw hook | What Free-Context does |
| --- | --- |
| `before_tool_call` | Protect rules (block, or ask for approval) and redirection of whole reads of large files |
| `after_tool_call`, `message_received` | Session log (files changed, commands, requests) |
| `session_start` | Project memory, added to the first prompt |
| `after_compaction` | Session Guide, added to the next prompt (OpenClaw compaction hooks cannot inject text) |

## Install

1. Build Free-Context: `npm install && npm run build` at the repository root.
2. Tell the plugin how to run the CLI, for example
   `FREE_CONTEXT_CLI="node /path/to/free-context/dist/cli.js"` (default: `free-context` on the PATH).
3. Install this folder as an OpenClaw plugin, following OpenClaw's plugin documentation.
4. `message_received` needs conversation access: the manifest requests it
   (`contracts.conversationAccess`); depending on your OpenClaw setup you may also need
   `hooks.allowConversationAccess: true`.

Each hook starts the CLI (about 0.2 s on a 2014 laptop). If Free-Context fails, the plugin logs a warning and never
blocks OpenClaw.

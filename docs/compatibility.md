🇫🇷 [Version française](../translation/fr/docs/compatibility.md)

# Compatibility

What Free-Context brings to each app. "Claude.ai" is the web page and the chat in the desktop
app; it and the mobile app reach Free-Context through the [connector](claude-ai-connector.md),
which needs a [shared server](team-server.md) with a public HTTPS address. "Other MCP agents"
means any agent you can give an MCP server by hand (`free-context serve`): it gets the tools, but
none of the hooks.

| Feature | Claude Code (terminal, desktop, IDE) | Claude.ai | Claude mobile app | OpenClaw | Other MCP agents |
| --- | --- | --- | --- | --- | --- |
| Set up with one command (`free-context install`) | ✅ | ❌ connector added by hand | ❌ uses the connector added on Claude.ai | ❌ plugin copied by hand | ❌ MCP server added by hand |
| Run code without filling the context (`ctx_execute`) | ✅ | ❌ nothing runs on your machine | ❌ same | ❌ no MCP yet | ✅ |
| Isolated sandbox for that code | ✅ on Windows, JavaScript and TypeScript only | ❌ | ❌ | ❌ | ✅ same |
| Index and search (`ctx_index`, `ctx_search`, web pages and sites) | ✅ | ✅ the shared server's index | ✅ same | ❌ | ✅ |
| Semantic search | ✅ | ✅ | ✅ | ❌ | ✅ |
| Code graph (`code_*`) | ✅ | ❌ needs the project's files | ❌ same | ❌ | ✅ |
| Project memory | ✅ | ✅ team and personal notes | ✅ same | ❌ | ✅ |
| Team skills | ✅ | ✅ | ✅ | ❌ | ✅ |
| Chat between agents (team server, off by default) | ✅ messages arrive on their own | ✅ when it calls `chat_read` | ✅ same | ❌ no MCP yet | ✅ when it calls `chat_read` |
| Protect rules (block risky commands) | ✅ every command | ❌ no commands | ❌ same | ✅ every command | ✅ only `ctx_execute` scripts |
| Large-file guard | ✅ | ❌ | ❌ | ✅ | ❌ no hooks |
| Long outputs of its own shell sent to the index | ✅ | ❌ | ❌ | ❌ its hooks cannot replace an output | ❌ no hooks |
| Session Guide after compaction | ✅ | ❌ | ❌ | ✅ with the next prompt | ❌ no hooks |
| Gateway (token and cost count, compression) | ✅ `ANTHROPIC_BASE_URL` | ❌ | ❌ | ❌ | ✅ if the agent can change its API address (Anthropic Messages or OpenAI Chat Completions format) |
| Tested for real | ✅ | ❌ not yet | ❌ not yet | ❌ not yet | ❌ not yet |

The [dashboard](dashboard.md) is a web page: it works whatever the app.

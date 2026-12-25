🇫🇷 [Version française](../translation/fr/docs/claude-ai-connector.md)

# Claude.ai and mobile connector (optional)

The shared server can be added to Claude.ai as a custom connector, and then used from the web,
desktop and mobile apps: index search, web pages, memory. Commands still only run through the
light client on your machine.

1. **Remote access must be on.** It is off by default on a server that listens on 127.0.0.1,
   and on by default for a "server only" install (`--server`). Check or change it with
   `free-context remote`, `free-context remote on|off`, or in the dashboard settings. It applies
   at once; the light client is always served. "Off" turns off connectors such as Claude.ai, not
   access as such: whoever holds a team token can still use the server, with the light client or
   a tool that sends its header. To cut someone off, remove their account.
2. **The server needs a public HTTPS address**, because Claude connects from Anthropic's servers.
   Either give the server a certificate for your domain (for example Let's Encrypt's, from
   certbot), renewed certificates are picked up without a restart:
   `free-context server --host 0.0.0.0 --tls-cert fullchain.pem --tls-key privkey.pem`
   (also `FREE_CONTEXT_TLS_CERT` and `FREE_CONTEXT_TLS_KEY`); or put a reverse proxy in front
   of port 8789, for example with Caddy: `free-context.example.com { reverse_proxy 127.0.0.1:8789 }`.
3. **In Claude.ai**: Settings, Connectors, Add custom connector. Address:
   `https://free-context.example.com/mcp`. Sign-in: API key, header `Authorization`, value
   `Bearer fc_...` (your team token, with the word Bearer).

**To allow less from afar** (dashboard, Settings, Remote access; or `free-context config` on the
server), keep the [administration on the local network](team-server.md#limits-of-remote-access) and
turn on **No web tools for connectors**: Claude.ai then no longer gets `ctx_fetch_and_index` and
`ctx_crawl`, so a conversation cannot make the server open web pages. It still searches what is
indexed; the light client keeps both tools. A conversation already open may need to be started again.

Everyone who uses the same connector with the same token is the same person for the server
(shared personal notes). Not yet tested with the real Claude.ai.

🇫🇷 [Version française](../translation/fr/docs/gateway.md)

# Self-hosted gateway

A local proxy between your agents and the model APIs: each request goes through middlewares
(accounts, quotas, rate limit), is logged (model, tokens, estimated cost), and is sent on to
the original API with your own key, which is never stored. Streaming is passed through as is.

```sh
free-context gateway                           # listens on http://127.0.0.1:8787
ANTHROPIC_BASE_URL=http://127.0.0.1:8787 claude  # Claude Code goes through the gateway
```

| Route                  | Default upstream API        | Variable to change it             |
| ---------------------- | --------------------------- | --------------------------------- |
| `/v1/messages`         | `https://api.anthropic.com` | `FREE_CONTEXT_ANTHROPIC_UPSTREAM` |
| `/v1/chat/completions` | `https://api.openai.com`    | `FREE_CONTEXT_OPENAI_UPSTREAM`    |

OpenAI's Responses API is not supported yet. When OpenAI streams its answer, it only gives the token
counts if the request asks for them (`stream_options.include_usage`); without them the request is
logged without a cost.

The log is in `gateway.sqlite`. Costs use the prices shipped with the version (dollars per million
tokens). To change or add one, edit it in the dashboard (Settings, Gateway) or in `prices.json` in
the data folder: that file holds only your changes, so a new version still brings its new prices,
and yours win. `free-context doctor` shows how many models have a price. The dashboard's "$ saved"
card uses the input price of the first model (the one chosen in Settings, else yours first). [The shipped
prices](../assets/prices.json)
are the Claude API prices of
2026-12-22, taken from <https://platform.claude.com/docs/en/about-claude/pricing> (cacheWrite is the
5-minute cache write, cacheWrite1h the 1-hour one; without cacheWrite1h, both are counted at
cacheWrite), and the OpenAI
API prices of 2026-12-21, from <https://developers.openai.com/api/docs/pricing> (Standard tier;
cacheRead is the cached input, and no cacheWrite: OpenAI's usage
does not report cache writes). A model may have `longPrompt`: other prices, for a request whose
prompt (input, cache reads and cache writes together) is over `over` tokens; the whole request then
takes them, as both companies bill it (Claude Haiku 5.5 over 100,000 tokens, several OpenAI models
over 272,000). Prices change: check those pages before relying on them. A model
name with a date after it (`gpt-5.4-2026-03-05`) takes the price of its name without the date.
Each entry:

```json
{
	"exact-model-name": {
		"input": 3,
		"output": 15,
		"cacheRead": 0.3,
		"cacheWrite": 3.75
	}
}
```

## Compressing tool results

The whole conversation is sent to the model again at each turn, so a 300 KB build log read
once is paid for at every later request. With this line in `gateway.json`:

```json
{ "compressToolResultsOver": 20000 }
```

any tool result larger than 20,000 bytes is shortened to its beginning and end before it leaves
for the API. Its full text is indexed in Free-Context, and the shortened text tells the agent
the source to give `ctx_search` to find any line of it. The same output always gives the same
shortened text, so the API's prompt cache keeps working. Off when the line is absent; text
typed by the user is never touched.

## Teams

To share one gateway between several developers, create `gateway.json` in the data folder:

```json
{
	"auth": "required",
	"quota": { "monthlyRequests": 5000, "mode": "hard", "overage": 500 },
	"requestsPerMinute": 60,
	"retentionDays": 30
}
```

```sh
free-context team add alice           # prints alice's token once (fc_...)
free-context team list
free-context team remove alice
free-context gateway --host 0.0.0.0   # refused while "auth" is "off"
```

Each developer sends their token in the `x-free-context-token` header; the gateway removes it
before forwarding. Quota `soft` only warns, `hard` refuses beyond `monthlyRequests + overage`.
The log is purged after `retentionDays`.

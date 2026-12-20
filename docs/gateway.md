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

The log is in `gateway.sqlite`. To get costs, create `prices.json` in the data folder (dollars per
million tokens). No prices are provided by default because they change often:

```json
{
	"nom-exact-du-modele": {
		"input": 3,
		"output": 15,
		"cacheRead": 0.3,
		"cacheWrite": 3.75
	}
}
```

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

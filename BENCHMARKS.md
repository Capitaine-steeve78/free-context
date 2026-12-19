🇫🇷 [Version française](BENCHMARKS.fr.md)

# Benchmarks

```sh
npm run bench
```

## Method

`bench/bench.mjs` generates its inputs from a fixed seed, so every run measures the same data.
It then calls the real tools through an MCP client, exactly as an agent would.

- **Without**: the raw output that a plain shell command or read tool would put in the context.
- **With**: the text the Free-Context tool returns to the agent.
- **Answer kept**: the line the agent was looking for (an error, a deprecated call, a doc
  section) is still in what the tool returns. A saving that loses the answer would be worthless.
- **Tokens**: estimated at 4 characters per token, the same rule as `ctx_stats`. Real tokenizers
  differ a little; the ratio is what matters.

The scenarios:

| Scenario      | What the agent does                                                             |
| ------------- | ------------------------------------------------------------------------------- |
| Large log     | Prints a 12,000-line log with `ctx_execute`, intent "ERROR timeout".            |
| Monorepo grep | Prints 3,000 grep matches, intent "legacyInitDeprecated".                       |
| Large doc     | Indexes a 300-section API reference with `ctx_index`, then one `ctx_search`.     |

Search quality: each of the 20 doc topics is searched by name and must come first.

## Results

Node v26.13.0, Windows 10, 2026-12-19:

| Scenario                            | Without (raw)              | With Free-Context      | Saved | Answer kept |
| ----------------------------------- | -------------------------- | ---------------------- | ----- | ----------- |
| Large log (12k lines)               | 931.7 KB (~238,526 tokens) | 2.6 KB (~660 tokens)   | 99.7% | yes         |
| Monorepo grep (3k matches)          | 232.2 KB (~59,432 tokens)  | 2.6 KB (~662 tokens)   | 98.9% | yes         |
| Large doc (300 sections) + 1 search | 504.1 KB (~129,058 tokens) | 4.6 KB (~1,173 tokens) | 99.1% | yes         |

Search: 20/20 topics ranked first; median 2.1 ms per `ctx_search` (MCP round trip included).

## Limits of this benchmark

- The data is generated, not taken from real projects; real logs are less repetitive.
- An agent often runs a few more searches after the first one. Each one costs about as much
  as the "With" column of the doc scenario.
- Outputs larger than 1 MB are cut by the sandbox before indexing: a line after the first
  megabyte is not found. That is why the log scenario stays under 1 MB.
- Semantic search is not measured (it needs Ollama).

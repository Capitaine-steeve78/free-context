🇫🇷 [Version française](../translation/fr/docs/semantic-search.md)

# Semantic search (optional)

By default `ctx_search` matches words. With a local [Ollama](https://ollama.com), it can also
match meaning (a search for "car" finds a passage about an "automobile"):

```sh
ollama pull nomic-embed-text
FREE_CONTEXT_EMBEDDINGS=ollama free-context serve
```

| Variable                       | Default                  |
| ------------------------------ | ------------------------ |
| `FREE_CONTEXT_EMBEDDINGS`      | `off` (or `ollama`)      |
| `FREE_CONTEXT_OLLAMA_URL`      | `http://127.0.0.1:11434` |
| `FREE_CONTEXT_EMBEDDING_MODEL` | `nomic-embed-text`       |

The same settings can be saved in `embeddings.json` in the data folder (from the dashboard);
the variables win when both are set. Vectors are stored in the same SQLite file. If Ollama does not answer, the search falls back to
words only and says so. Not yet tested with a real Ollama.

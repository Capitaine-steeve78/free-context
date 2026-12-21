🇫🇷 [Version française](../translation/fr/docs/semantic-search.md)

# Semantic search

`ctx_search` matches words, and also meaning: a search for "how do clients get their money
back" finds a passage about "refunds". No other program is needed. Free-Context runs a small
embedding model itself, [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2)
(Apache-2.0), with ONNX Runtime compiled to WebAssembly, also inside the standalone binary.

The model is trained mostly on English: it works less well on other languages.

The model (about 23 MB) is downloaded once, at the first search, from a fixed revision on
Hugging Face, checked against known hashes, and kept in `models/` in the data folder. Nothing
else leaves the machine. Each passage takes about 30 ms to embed on a laptop, done at the first
search after it was indexed. Without network at the first search, the search uses words only
and says so.

| Setting (variable, or `embeddings.json` from the dashboard) | Default |
| ------------------------------------------------------------ | ------- |
| `FREE_CONTEXT_EMBEDDINGS` / `provider`                       | `local` (or `ollama`, `off`) |
| `FREE_CONTEXT_OLLAMA_URL` / `url`                            | `http://127.0.0.1:11434` |
| `FREE_CONTEXT_EMBEDDING_MODEL` / `model`                     | `nomic-embed-text` (Ollama only) |

With [Ollama](https://ollama.com) already installed, `"provider": "ollama"` uses it instead (faster
with a GPU). Not yet tested with a real Ollama. The variables win over the file. Vectors are
stored in the same SQLite file as the index.

🇫🇷 [Version française](../translation/fr/docs/semantic-search.md)

# Semantic search

`ctx_search` matches words, and also meaning: a search for "how do clients get their money
back" finds a passage about "refunds", even in another language. No other program is needed:
Free-Context runs a small embedding model itself, with ONNX Runtime compiled to WebAssembly, also
inside the standalone binary.

The install asks which model to use (`free-context embeddings` asks again; without a terminal,
nothing is asked and the default applies):

| Choice | Model | Size | Languages |
| --- | --- | --- | --- |
| `multilingual` (default) | [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) (MIT), Latin-script vocabulary only | about 68 MB | French, English, code, Spanish, German and other languages written in Latin script, also across them |
| `all-languages` | [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) (MIT) | about 135 MB | also Russian, Chinese, Arabic and about 100 others |
| `light` | [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) (Apache-2.0) | about 23 MB | English mostly |
| `off` | none | | words only |

The default model is multilingual-e5-small with only the word pieces written in Latin script
(110,000 of 250,000). The rest of the model is unchanged, so a text in Latin script gets exactly the
same vector as with the full model, with half the size on disk and about 300 MB less memory. Text in
another script becomes unknown words: choose `all-languages` for it.

The model is made ready at install (and by `free-context embeddings`), or else at the first search.
It is downloaded once from a fixed revision on Hugging Face, checked against known hashes, and kept
in `models/` in the data folder. The default model comes ready from the project's CDN (68 MB),
checked against its known hashes. If the CDN fails or serves anything else, it can be made on the
machine instead, once you allow it: `free-context install` and `free-context embeddings` ask (a
second time after a no), and the dashboard has the box "Make the model on this machine" (Settings,
Search and web; `"makeHere": true` in `embeddings.json`). Without a terminal to ask in, nothing is
made and searches use words only. The model is made from the full model (`src/embeddings/latin.ts`,
about 1.5 s and 500 MB of memory at its peak), checked the same way, then the full model is deleted,
unless it was already there. Nothing else leaves the machine.

Each passage is turned into a vector in the background, as soon as it is indexed: about 0.7 s for
300 words on a 2014 laptop ([measures](../BENCHMARKS.md)). A search does not wait for a long queue:
what has no vector yet is found by its words. Of a long command output, only the first and last 25
passages get a vector. The model runs in a process of its own, below the priority of your programs,
stopped after 5 idle minutes. It uses one processor core, or two on a machine with at least 4 cores
and 2 GB of free memory, about 500 MB each: change it in the dashboard (Settings, General,
"Resources") or with `modelCores` in `resources.json`.

Changing the model computes the vectors again, at the next search. Without network at the first
search, the search uses words only and says so.

| Setting (variable, or `embeddings.json` from the dashboard) | Default |
| ------------------------------------------------------------ | ------- |
| `FREE_CONTEXT_EMBEDDINGS` / `provider`                       | `local` (or `ollama`, `off`) |
| `FREE_CONTEXT_EMBEDDING_MODEL` / `model`                     | `multilingual-e5-small-latin` (`nomic-embed-text` with Ollama) |
| `FREE_CONTEXT_OLLAMA_URL` / `url`                            | `http://127.0.0.1:11434` |

With [Ollama](https://ollama.com) already installed, `"provider": "ollama"` uses it instead (faster
with a GPU). Not yet tested with a real Ollama. The variables win over the file. Vectors are
stored in the same SQLite file as the index.

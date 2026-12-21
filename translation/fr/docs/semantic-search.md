🇬🇧 [English version](../../../docs/semantic-search.md)

# Recherche sémantique

`ctx_search` cherche des mots, et aussi le sens : chercher « comment les clients sont-ils
remboursés » trouve un passage sur les « refunds ». Aucun autre programme n'est nécessaire.
Free-Context fait tourner lui-même un petit modèle d'embeddings,
[all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) (Apache-2.0),
avec ONNX Runtime compilé en WebAssembly, y compris dans le binaire autonome. Le modèle est
entraîné surtout sur de l'anglais : il marche moins bien sur du texte en français.

Le modèle (environ 23 Mo) est téléchargé une fois, à la première recherche, depuis une révision
fixe sur Hugging Face, vérifié avec des empreintes connues, et gardé dans `models/` du dossier de
données. Rien d'autre ne sort de la machine. Chaque passage prend environ 30 ms sur un portable,
calculé à la première recherche après son indexation. Sans réseau à la première recherche, la
recherche se fait sur les mots seuls et le signale.

| Réglage (variable, ou `embeddings.json` depuis le dashboard) | Défaut |
| ------------------------------------------------------------ | ------ |
| `FREE_CONTEXT_EMBEDDINGS` / `provider`                       | `local` (ou `ollama`, `off`) |
| `FREE_CONTEXT_OLLAMA_URL` / `url`                            | `http://127.0.0.1:11434` |
| `FREE_CONTEXT_EMBEDDING_MODEL` / `model`                     | `nomic-embed-text` (Ollama seulement) |

Si [Ollama](https://ollama.com) est déjà installé, `"provider": "ollama"` l'utilise à la place
(plus rapide avec une carte graphique). Pas encore testé avec un vrai Ollama. Les variables
gagnent sur le fichier. Les vecteurs sont rangés dans le même fichier SQLite que l'index.

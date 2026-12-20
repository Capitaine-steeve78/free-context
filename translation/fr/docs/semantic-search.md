🇬🇧 [English version](../../../docs/semantic-search.md)

# Recherche sémantique (option)

Par défaut, `ctx_search` cherche des mots. Avec un [Ollama](https://ollama.com) local, il peut
aussi chercher par le sens (chercher « voiture » trouve un passage qui parle d'« automobile ») :

```sh
ollama pull nomic-embed-text
FREE_CONTEXT_EMBEDDINGS=ollama free-context serve
```

| Variable                       | Défaut                   |
| ------------------------------ | ------------------------ |
| `FREE_CONTEXT_EMBEDDINGS`      | `off` (ou `ollama`)      |
| `FREE_CONTEXT_OLLAMA_URL`      | `http://127.0.0.1:11434` |
| `FREE_CONTEXT_EMBEDDING_MODEL` | `nomic-embed-text`       |

Les mêmes réglages peuvent être enregistrés dans `embeddings.json` dans le dossier de données
(depuis le dashboard) ; les variables gagnent quand les deux sont définis. Les vecteurs sont
rangés dans le même fichier SQLite. Si Ollama ne répond pas, la recherche
continue sur les mots seuls et le signale. Pas encore testé avec un vrai Ollama.

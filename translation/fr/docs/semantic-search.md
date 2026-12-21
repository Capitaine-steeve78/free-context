🇬🇧 [English version](../../../docs/semantic-search.md)

# Recherche sémantique

`ctx_search` cherche des mots, et aussi le sens : chercher « comment récupérer son argent » trouve
un passage sur les « remboursements », même dans une autre langue. Aucun autre programme n'est
nécessaire : Free-Context fait tourner lui-même un petit modèle d'embeddings, avec ONNX Runtime
compilé en WebAssembly, y compris dans le binaire autonome.

L'installation demande quel modèle utiliser (`free-context embeddings` redemande ; sans terminal,
rien n'est demandé et le choix par défaut s'applique) :

| Choix | Modèle | Taille | Langues |
| --- | --- | --- | --- |
| `multilingual` (par défaut) | [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) (MIT) | environ 135 Mo | français et une centaine d'autres, aussi d'une langue à l'autre |
| `light` | [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) (Apache-2.0) | environ 23 Mo | surtout l'anglais |
| `off` | aucun | | les mots seuls |

Le modèle est téléchargé une fois, à la première recherche, depuis une révision fixe sur Hugging
Face, vérifié avec des empreintes connues, et gardé dans `models/` du dossier de données. Rien
d'autre ne sort de la machine. Chaque passage prend de 20 à 40 ms sur un portable, calculé à la
première recherche après son indexation. Changer de modèle recalcule les vecteurs, à la recherche
suivante. Sans réseau à la première recherche, la recherche se fait sur les mots seuls et le
signale.

| Réglage (variable, ou `embeddings.json` depuis le dashboard) | Défaut |
| ------------------------------------------------------------ | ------ |
| `FREE_CONTEXT_EMBEDDINGS` / `provider`                       | `local` (ou `ollama`, `off`) |
| `FREE_CONTEXT_EMBEDDING_MODEL` / `model`                     | `multilingual-e5-small` (`nomic-embed-text` avec Ollama) |
| `FREE_CONTEXT_OLLAMA_URL` / `url`                            | `http://127.0.0.1:11434` |

Si [Ollama](https://ollama.com) est déjà installé, `"provider": "ollama"` l'utilise à la place
(plus rapide avec une carte graphique). Pas encore testé avec un vrai Ollama. Les variables
gagnent sur le fichier. Les vecteurs sont rangés dans le même fichier SQLite que l'index.

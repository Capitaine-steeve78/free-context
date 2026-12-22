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
| `multilingual` (par défaut) | multilingual-e5-small, vocabulaire en alphabet latin seulement | environ 68 Mo | français, anglais, code, espagnol, allemand et les autres langues en alphabet latin, aussi de l'une à l'autre |
| `all-languages` | [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) (MIT) | environ 135 Mo | aussi le russe, le chinois, l'arabe et une centaine d'autres |
| `light` | [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) (Apache-2.0) | environ 23 Mo | surtout l'anglais |
| `off` | aucun | | les mots seuls |

Le modèle par défaut est multilingual-e5-small réduit aux morceaux de mots en alphabet latin
(110 000 sur 250 000), fabriqué par `scripts/latin-model.mjs`. Le reste du modèle ne change pas :
un texte en alphabet latin reçoit exactement le même vecteur qu'avec le modèle complet, pour deux
fois moins de téléchargement et environ 300 Mo de mémoire en moins. Un texte dans un autre
alphabet devient des mots inconnus : choisis `all-languages` pour lui.

Le modèle est téléchargé une fois, à la première recherche, vérifié avec des empreintes connues,
et gardé dans `models/` du dossier de données : les modèles complets depuis une révision fixe sur
Hugging Face, celui par défaut depuis la release `model-e5-latin-1` de ce dépôt, avec la notice MIT
d'origine. Rien
d'autre ne sort de la machine. Chaque passage prend de 20 à 40 ms sur un portable, calculé à la
première recherche après son indexation. Changer de modèle recalcule les vecteurs, à la recherche
suivante. Sans réseau à la première recherche, la recherche se fait sur les mots seuls et le
signale.

| Réglage (variable, ou `embeddings.json` depuis le dashboard) | Défaut |
| ------------------------------------------------------------ | ------ |
| `FREE_CONTEXT_EMBEDDINGS` / `provider`                       | `local` (ou `ollama`, `off`) |
| `FREE_CONTEXT_EMBEDDING_MODEL` / `model`                     | `multilingual-e5-small-latin` (`nomic-embed-text` avec Ollama) |
| `FREE_CONTEXT_OLLAMA_URL` / `url`                            | `http://127.0.0.1:11434` |

Si [Ollama](https://ollama.com) est déjà installé, `"provider": "ollama"` l'utilise à la place
(plus rapide avec une carte graphique). Pas encore testé avec un vrai Ollama. Les variables
gagnent sur le fichier. Les vecteurs sont rangés dans le même fichier SQLite que l'index.

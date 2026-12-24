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
| `multilingual` (par défaut) | [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) (MIT), vocabulaire en alphabet latin seulement | environ 68 Mo | français, anglais, code, espagnol, allemand et les autres langues en alphabet latin, aussi de l'une à l'autre |
| `all-languages` | [multilingual-e5-small](https://huggingface.co/intfloat/multilingual-e5-small) (MIT) | environ 135 Mo | aussi le russe, le chinois, l'arabe et une centaine d'autres |
| `light` | [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) (Apache-2.0) | environ 23 Mo | surtout l'anglais |
| `off` | aucun | | les mots seuls |

Le modèle par défaut est multilingual-e5-small réduit aux morceaux de mots en alphabet latin
(110 000 sur 250 000). Le reste du modèle ne change pas : un texte en alphabet latin reçoit
exactement le même vecteur qu'avec le modèle complet, pour deux fois moins de place sur le disque
et environ 300 Mo de mémoire en moins. Un texte dans un autre alphabet devient des mots inconnus :
choisissez `all-languages` pour lui.

Le modèle est préparé à l'installation (et par `free-context embeddings`), sinon à la première
recherche. Il est téléchargé une fois depuis une révision fixe sur Hugging Face, vérifié avec des
empreintes connues, et gardé dans `models/` du dossier de données. Le modèle par défaut arrive prêt
depuis le CDN du projet (68 Mo), vérifié avec ses empreintes connues. Si le CDN échoue ou renvoie
autre chose, il peut être fabriqué sur la machine à la place, une fois que vous l'avez permis :
`free-context install` et `free-context embeddings` le demandent (une seconde fois après un non), et
le dashboard a la case « Fabriquer le modèle sur cette machine » (Réglages, Recherche et web ;
`"makeHere": true` dans `embeddings.json`). Sans terminal pour poser la question, rien n'est
fabriqué et les recherches se font sur les mots seuls. Il est fabriqué à partir du modèle complet
(`src/embeddings/latin.ts`, environ 1,5 s et 500 Mo de mémoire au plus haut), vérifié de la même
façon, puis le modèle complet est supprimé, sauf s'il était déjà là. Rien d'autre ne sort de la
machine.

Chaque passage reçoit son vecteur en arrière-plan, dès qu'il est indexé : environ 0,7 s pour 300
mots sur un portable de 2014 ([mesures](../BENCHMARKS.md)). Une recherche n'attend pas une longue
file : ce qui n'a pas encore de vecteur est trouvé par ses mots. D'une longue sortie de commande,
seuls les 25 premiers et 25 derniers passages ont un vecteur. Le modèle tourne dans son propre
processus, avec une priorité plus basse que vos programmes, arrêté après 5 minutes sans travail. Il
utilise un cœur du processeur, ou deux sur une machine avec au moins 4 cœurs et 2 Go de mémoire
libre, environ 500 Mo chacun : ça se change dans le dashboard (Réglages, Général, « Ressources ») ou
avec `modelCores` dans `resources.json`.

Changer de modèle recalcule les vecteurs, à la recherche suivante. Sans réseau à la première
recherche, la recherche se fait sur les mots seuls et le signale.

| Réglage (variable, ou `embeddings.json` depuis le dashboard) | Défaut |
| ------------------------------------------------------------ | ------ |
| `FREE_CONTEXT_EMBEDDINGS` / `provider`                       | `local` (ou `ollama`, `off`) |
| `FREE_CONTEXT_EMBEDDING_MODEL` / `model`                     | `multilingual-e5-small-latin` (`nomic-embed-text` avec Ollama) |
| `FREE_CONTEXT_OLLAMA_URL` / `url`                            | `http://127.0.0.1:11434` |

Si [Ollama](https://ollama.com) est déjà installé, `"provider": "ollama"` l'utilise à la place
(plus rapide avec une carte graphique). Pas encore testé avec un vrai Ollama. Les variables
gagnent sur le fichier. Les vecteurs sont rangés dans le même fichier SQLite que l'index.

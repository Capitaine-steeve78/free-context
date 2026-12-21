🇬🇧 [English version](../../../docs/gateway.md)

# Gateway self-host

Un proxy local entre tes agents et les API de modèles : chaque requête passe par des middlewares
(comptes, quotas, limite de débit), est journalisée (modèle, tokens, coût estimé) et repart vers
l'API d'origine avec ta propre clé, qui n'est jamais stockée. Le streaming est transmis tel quel.

```sh
free-context gateway                       # écoute sur http://127.0.0.1:8787
ANTHROPIC_BASE_URL=http://127.0.0.1:8787 claude  # Claude Code passe par le gateway
```

| Route                  | API d'origine par défaut    | Variable pour la changer          |
| ---------------------- | --------------------------- | --------------------------------- |
| `/v1/messages`         | `https://api.anthropic.com` | `FREE_CONTEXT_ANTHROPIC_UPSTREAM` |
| `/v1/chat/completions` | `https://api.openai.com`    | `FREE_CONTEXT_OPENAI_UPSTREAM`    |

Le journal est dans `gateway.sqlite`. Pour avoir les coûts, crée `prices.json` dans le dossier de
données (dollars par million de tokens) ; aucun prix n'est fourni par défaut car ils changent souvent :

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

## Compression des résultats d'outils

Toute la conversation est renvoyée au modèle à chaque tour : un log de build de 300 Ko lu une
fois est donc payé à chaque requête suivante. Avec cette ligne dans `gateway.json` :

```json
{ "compressToolResultsOver": 20000 }
```

tout résultat d'outil de plus de 20 000 octets est réduit à son début et à sa fin avant de partir
vers l'API. Son texte complet est indexé dans Free-Context, et le texte réduit donne à l'agent la
source à passer à `ctx_search` pour en retrouver n'importe quelle ligne. Une même sortie donne
toujours le même texte réduit, donc le cache de prompt de l'API continue de marcher. Désactivé
sans cette ligne ; le texte tapé par l'utilisateur n'est jamais touché.

## Équipes

Pour partager un gateway entre plusieurs développeurs, crée `gateway.json` dans le dossier de données :

```json
{
	"auth": "required",
	"quota": { "monthlyRequests": 5000, "mode": "hard", "overage": 500 },
	"requestsPerMinute": 60,
	"retentionDays": 30
}
```

```sh
free-context team add alice           # affiche le jeton d'alice une seule fois (fc_...)
free-context team list
free-context team remove alice
free-context gateway --host 0.0.0.0   # refusé tant que "auth" vaut "off"
```

Chaque développeur envoie son jeton dans l'en-tête `x-free-context-token` ; le gateway le retire
avant de transmettre. Un quota `soft` prévient seulement, `hard` refuse au-delà de
`monthlyRequests + overage`. Le journal est purgé après `retentionDays` jours.

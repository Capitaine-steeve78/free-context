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

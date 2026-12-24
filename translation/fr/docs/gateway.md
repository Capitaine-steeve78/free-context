🇬🇧 [English version](../../../docs/gateway.md)

# Gateway self-host

Un proxy local entre vos agents et les API de modèles : chaque requête passe par des middlewares
(comptes, quotas, limite de débit), est journalisée (modèle, tokens, coût estimé) et repart vers
l'API d'origine avec votre propre clé, qui n'est jamais stockée. Le streaming est transmis tel quel.

```sh
free-context gateway                       # écoute sur http://127.0.0.1:8787
ANTHROPIC_BASE_URL=http://127.0.0.1:8787 claude  # Claude Code passe par le gateway
```

| Route                  | API d'origine par défaut    | Variable pour la changer          |
| ---------------------- | --------------------------- | --------------------------------- |
| `/v1/messages`         | `https://api.anthropic.com` | `FREE_CONTEXT_ANTHROPIC_UPSTREAM` |
| `/v1/chat/completions` | `https://api.openai.com`    | `FREE_CONTEXT_OPENAI_UPSTREAM`    |

L'API Responses d'OpenAI n'est pas encore prise en charge. Quand OpenAI répond en streaming, il ne
donne le nombre de tokens que si la requête le demande (`stream_options.include_usage`) ; sinon la
requête est notée sans coût.

Le journal est dans `gateway.sqlite`. Les coûts utilisent les prix fournis avec la version
(dollars par million de tokens). Pour en changer ou en ajouter un, modifiez-le dans le dashboard
(Réglages, Passerelle) ou dans `prices.json` du dossier de données : ce fichier ne garde que vos
changements, donc une nouvelle version apporte quand même ses nouveaux prix, et les vôtres gagnent.
`free-context doctor` affiche combien de modèles ont un prix. La carte « $ économisés » du dashboard
prend le prix d'entrée du premier modèle (celui choisi dans Réglages, sinon les vôtres d'abord). [Les prix
fournis](../../../assets/prices.json)
sont les prix de l'API Claude du 22/12/2026, pris sur
<https://platform.claude.com/docs/en/about-claude/pricing> (cacheWrite = écriture dans le cache de
5 minutes, cacheWrite1h = celle d'une heure ; sans cacheWrite1h, les deux sont comptées à
cacheWrite), et les prix de l'API OpenAI du
21/12/2026, pris sur <https://developers.openai.com/api/docs/pricing> (niveau Standard ;
cacheRead = l'entrée en cache, et pas de cacheWrite : l'usage renvoyé par
OpenAI ne compte pas les écritures dans le cache). Un modèle peut avoir `longPrompt` : d'autres
prix, pour
une requête dont le prompt (entrée, lectures et écritures du cache ensemble) dépasse `over` tokens ;
toute la requête les prend alors, comme les deux entreprises le facturent (Claude Haiku 5.5
au-delà de 100 000 tokens, plusieurs modèles OpenAI au-delà de 272 000). Les prix changent : vérifiez
ces pages avant de
vous y fier. Un nom de modèle suivi d'une date (`gpt-5.4-2026-03-05`) prend le prix de son nom sans la
date. Chaque entrée :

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

Pour partager un gateway entre plusieurs développeurs, créez `gateway.json` dans le dossier de
données :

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

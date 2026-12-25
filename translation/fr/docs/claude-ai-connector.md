🇬🇧 [English version](../../../docs/claude-ai-connector.md)

# Connecteur Claude.ai et mobile (option)

Le serveur partagé peut être ajouté à Claude.ai comme connecteur personnalisé, puis utilisé depuis
le web, l'application de bureau et le mobile : recherche dans l'index, pages web, mémoire. Les
commandes ne tournent toujours que par le client léger, sur votre machine.

1. **L'accès distant doit être activé.** Il est désactivé par défaut sur un serveur qui écoute
   sur 127.0.0.1, et activé par défaut pour une installation « server only » (`--server`). Vérifiez
   ou changez-le avec `free-context remote`, `free-context remote on|off`, ou dans les réglages du
   dashboard. Ça s'applique tout de suite ; le client léger est toujours servi. « Off » coupe les
   connecteurs comme Claude.ai, pas l'accès en lui-même : qui a un jeton d'équipe peut toujours
   utiliser le serveur, avec le client léger ou un outil qui envoie son en-tête. Pour couper
   quelqu'un, supprimez son compte.
2. **Le serveur a besoin d'une adresse HTTPS publique**, car Claude se connecte depuis les serveurs
   d'Anthropic. Soit vous donnez au serveur un certificat pour votre domaine (par exemple celui de
   Let's Encrypt, obtenu avec certbot), et un certificat renouvelé est pris sans redémarrage :
   `free-context server --host 0.0.0.0 --tls-cert fullchain.pem --tls-key privkey.pem`
   (aussi `FREE_CONTEXT_TLS_CERT` et `FREE_CONTEXT_TLS_KEY`) ; soit vous mettez un reverse proxy devant
   le port 8789, par exemple avec Caddy : `free-context.example.com { reverse_proxy 127.0.0.1:8789 }`.
3. **Dans Claude.ai** : Paramètres, Connecteurs, Ajouter un connecteur personnalisé. Adresse :
   `https://free-context.example.com/mcp`. Connexion : clé API, en-tête `Authorization`, valeur
   `Bearer fc_...` (votre jeton d'équipe, avec le mot Bearer).

**Pour permettre moins de choses à distance** (dashboard, Réglages, Accès distant ; ou
`free-context config` sur le serveur), gardez
l'[administration sur le réseau local](team-server.md#limites-de-laccès-distant) et activez **Pas
d'outils web pour les connecteurs** : Claude.ai n'a alors plus `ctx_fetch_and_index` ni
`ctx_crawl`, et une conversation ne peut plus faire ouvrir de pages web au serveur. Elle cherche
toujours dans ce qui est indexé ; le client léger garde les deux outils. Il peut falloir recommencer
une conversation déjà ouverte.

Tous ceux qui utilisent le même connecteur avec le même jeton sont la même personne pour le
serveur (notes personnelles partagées). Pas encore testé avec le vrai Claude.ai.

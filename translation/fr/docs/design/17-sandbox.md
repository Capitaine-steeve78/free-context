🇬🇧 [English version](../../../../docs/design/17-sandbox.md)

# Idée 17 : un sandbox isolé

## Objectif
Le code lancé par `ctx_execute` ne voit que son dossier temporaire et le dossier du projet, et
n'a pas de réseau, sauf si l'utilisateur l'autorise. Décision du mainteneur : réseau bloqué par
défaut, accès limité au dossier du projet.

## Réglages
`sandbox.json` dans le dossier de données, lu à chaque exécution (réglages du dashboard, ou à la
main) : `{ "network": false, "isolation": "auto" }`. `"isolation": "off"` revient à un simple
sous-processus.

## Ce que chaque système permet (vérifié dans la doc actuelle, décembre 2026)
- **Linux : bubblewrap (`bwrap`).** Nouveaux espaces de noms de montage, de processus, d'IPC et
  de réseau ; dossiers système en lecture seule, les deux dossiers en lecture-écriture, un
  `/tmp` vide. Il faut les espaces de noms utilisateur sans privilège : la règle AppArmor
  d'Ubuntu 24.04 peut les interdire, donc Free-Context essaie `bwrap` une fois et se rabat sur le
  niveau suivant en cas d'échec. Source : github.com/containers/bubblewrap.
- **JavaScript et TypeScript, sur tous les systèmes : le modèle de permissions de Node** (stable
  depuis Node 23.5 ; `--allow-net` depuis Node 25). Node prévient qu'il « ne protège pas contre
  un code malveillant » : les liens symboliques sont suivis. Source :
  nodejs.org/api/permissions.html.
- **macOS : `sandbox-exec`**, déprécié par Apple mais toujours fonctionnel, avec un profil qui
  refuse le réseau et l'écriture hors des deux dossiers.
- **Windows :** limiter un processus (jeton restreint, AppContainer, intégrité basse) demande du
  code natif (`CreateProcessAsUser`), et une règle de pare-feu par programme demande les droits
  administrateur. Rien d'utilisable depuis une simple ligne de commande : Python, shell et
  PowerShell n'y sont pas encore isolés.
- **Docker** (serveurs) : `--network none` et le projet comme seul volume ; une image par langage.

## Étapes
1. **Faite.** `src/core/isolation.ts` : réglages, bubblewrap sous Linux, permissions de Node pour
   JavaScript/TypeScript ailleurs ; `free-context doctor` dit ce qui s'applique. Testé sous
   Windows (JavaScript ne peut ni lire hors du projet ni joindre le réseau) ; la CI installe
   bubblewrap sous Linux pour tester tous les langages.
2. **Faite.** macOS : un profil `sandbox-exec` par exécution : pas de réseau, écriture seulement
   dans les deux dossiers, pas de lecture du contenu des fichiers de l'utilisateur ailleurs
   (`/Users`, autres disques, dossiers temporaires). Pas encore essayé sur un Mac : la CI en a
   maintenant un, qui lance les mêmes tests.
3. **Faite.** Docker en option pour les serveurs : `"isolation": "docker"` lance chaque script
   dans un conteneur jetable (`--network none`, les deux dossiers montés au même chemin, les
   identifiants de l'utilisateur, `timeout` à l'intérieur pour qu'il s'arrête même si le client
   est tué). Une image par langage, remplaçable avec `"images": { "python": "..." }`. Hôtes Linux
   et macOS seulement. Testé par la CI Linux, pas sur ce PC (pas de Docker ici).
4. **Faite.** Au délai dépassé, tout l'arbre de processus s'arrête (groupe de processus sous
   Unix, `taskkill /T` sous Windows), pas seulement le processus principal.

## Limites
- Le dossier du projet est celui de `cwd`, ou le dossier où l'agent a lancé Free-Context. Si
  c'est ton dossier personnel, le code le voit en entier.
- Sous Windows, seuls JavaScript et TypeScript sont limités.

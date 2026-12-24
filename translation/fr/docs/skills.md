🇬🇧 [English version](../../../docs/skills.md)

# Les skills et leur marketplace

Un skill est un court mode d'emploi que ton agent ouvre seulement quand une tâche y correspond. Tout
se passe dans l'onglet Skills du [dashboard](dashboard.md). Sur un
[serveur d'équipe](team-server.md), un admin s'en occupe pour toute l'équipe.

## Les skills fournis avec Free-Context

| Skill            | Quand l'agent s'en sert                                                        |
| ---------------- | ------------------------------------------------------------------------------ |
| [`review-changes`](../../../assets/skills/review-changes/SKILL.md) | Avant de commiter ou d'ouvrir une pull request.                                |
| [`find-the-cause`](../../../assets/skills/find-the-cause/SKILL.md) | Quand un test échoue ou que quelque chose ne marche pas, avant de changer le code. |
| [`write-a-skill`](../../../assets/skills/write-a-skill/SKILL.md) | Quand tu veux transformer une tâche répétée en skill.                          |

Ensemble, ils coûtent environ 85 tokens au début d'une session. Ils sont activés sur une nouvelle
installation. Si Free-Context était déjà installé, ils arrivent désactivés : rien ne change pour ton
agent tant que tu ne les actives pas. Un skill supprimé ne revient pas.

## Suivre un dépôt

La partie Marketplace de l'onglet montre les skills de chaque dépôt GitHub suivi, trois pour
commencer. Ajoute n'importe quel dépôt public avec `github:compte/depot` : Free-Context trouve tous
les dossiers qui contiennent un `SKILL.md`, sauf dans les dossiers cachés comme `.claude`.
« Installer » montre d'abord tout le texte du skill : ton agent suivra ce qu'il dit.

Le dépôt est **vérifié**, ou non :

| Dépôt                      | Qui décide                                       | Mises à jour automatiques |
| -------------------------- | ------------------------------------------------ | ------------------------- |
| Vérifié par Free-Context   | La liste [`assets/skill-repos.txt`](../../../assets/skill-repos.txt) | Activées par défaut |
| Vérifié par toi            | Toi, en écrivant son nom ; sur cette installation seulement | Activées par défaut |
| Non vérifié                | Personne                                         | Désactivées par défaut    |

Tu peux changer les mises à jour automatiques de chaque dépôt.

## Les mises à jour

Free-Context cherche les nouvelles versions toutes les six heures pendant qu'il tourne, ou quand tu
le demandes. Ensuite :

- **mises à jour automatiques désactivées** : la nouvelle version attend. Tu vois ce qui change, ligne
  par ligne, puis tu l'installes ou tu l'ignores ;
- **mises à jour automatiques activées** : elle s'installe toute seule trois jours après que
  Free-Context l'a vue. Si elle change encore entre-temps, les trois jours repartent de zéro.

Même depuis un dépôt vérifié, une mise à jour attend ton accord quand :

- un script est nouveau ou modifié ;
- elle cite un site, ou un paquet à installer, qu'elle ne citait pas avant ;
- elle contient des caractères qui ne se voient pas à l'écran ;
- tu as modifié le skill toi-même.

Ces contrôles regardent le texte. Ils ne peuvent pas dire si une instruction est bonne : vérifie
seulement les dépôts des personnes en qui tu as confiance.

Les trois dernières versions remplacées sont gardées. Ouvre le skill, puis « Versions précédentes »,
pour revenir à l'une d'elles. La version quittée n'est plus proposée, seulement une plus récente.

## En cas de problème

- Un skill reconnu dangereux est ajouté à
  [`assets/skill-blocks.txt`](../../../assets/skill-blocks.txt), lu toutes les heures : il est
  désactivé partout et ne peut plus être activé.
- Si quelqu'un d'autre prend le nom d'un dépôt, plus rien n'y est lu : Free-Context compare le numéro
  que GitHub donne à chaque dépôt.
- Retirer un dépôt laisse ses skills en place, sans mises à jour.

## Les fichiers

Dans le [dossier des données](dashboard.md#où-sont-les-données) : `skill-repos.txt` contient les
dépôts que tu as ajoutés, un par ligne, sous la forme `github:compte/depot numéro verified` (les deux
derniers sont facultatifs), et `skill-market.json` ce qui est installé et d'où cela vient. Ton agent
doit demander avant d'y toucher. Tout ce qui est lu vient de GitHub, sans compte, et rien sur toi
n'est envoyé. Avec la variable `CI`, rien n'est cherché.

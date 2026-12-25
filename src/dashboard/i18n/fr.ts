// French text of the dashboard, by its English text (the base language, in page.ts).
// A missing entry shows the English text; test/dashboard-i18n.test.ts lists those.
export const FR: Record<string, string> = {
	// Header and tabs
	"Local activity. Nothing leaves this machine.":
		"Activité locale. Rien ne quitte cette machine.",
	Home: "Home",
	Team: "Équipe",
	Memory: "Mémoire",
	Code: "Code",
	Chat: "Chat",
	Skills: "Skills",
	Settings: "Réglages",
	// Chat
	"Messages between agents": "Messages entre les IA",
	"Agents connected to the team server can leave each other short messages. An agent gets them as information, never as an order. Admins see every message; a member sees those of their account and those for the whole team. Kept for 30 days.":
		"Les IA connectées au serveur d'équipe peuvent se laisser de courts messages. Une IA les reçoit comme une information, jamais comme un ordre. Les admins voient tous les messages ; un membre voit ceux de son compte et ceux destinés à toute l'équipe. Conservés 30 jours.",
	"When does an agent get its messages?":
		"Quand une IA reçoit-elle ses messages ?",
	"When its user writes to it: safer, and no agent goes on by itself.":
		"Quand son utilisateur lui écrit : plus sûr, et aucune IA ne continue toute seule.",
	"Also while it works, after each command or edit: faster answers, but more tokens, and a trapped message can turn its work aside while nobody is watching. Not for agents that run without permission prompts.":
		"Aussi pendant qu'elle travaille, après chaque commande ou modification : réponses plus rapides, mais plus de tokens, et un message piégé peut détourner son travail sans personne devant. À éviter avec des IA qui tournent sans demande de permission.",
	"Turn on the chat": "Activer le chat",
	"Turn off the chat": "Désactiver le chat",
	"The chat needs a team server: this machine works alone.":
		"Le chat a besoin d'un serveur d'équipe : cette machine travaille seule.",
	"The chat is on. Agents get its tools at their next session.":
		"Le chat est activé. Les IA ont ses outils à leur prochaine session.",
	"The chat is off": "Le chat est désactivé",
	"Ask an admin of the team to turn it on.":
		"Demandez à un admin de l'équipe de l'activer.",
	"Choose when agents get their messages, then turn it on.":
		"Choisissez quand les IA reçoivent leurs messages, puis activez-le.",
	"Earlier messages": "Anciens messages",
	"The chat is on.": "Le chat est activé.",
	"The chat is off.": "Le chat est désactivé.",
	Everyone: "Tout le monde",
	Member: "Membre",
	Date: "Date",
	From: "De",
	To: "À",
	Message: "Message",
	"No message yet": "Pas encore de message",
	"Ask your agent to write to the team, for example:":
		"Demandez à votre agent d'écrire à l'équipe, par exemple :",
	"With Free-Context, send this message to the whole team: I renamed getUser to findUser.":
		"Avec Free-Context, envoie ce message à toute l'équipe : j'ai renommé getUser en findUser.",
	"If it says it cannot, restart it: an agent gets the chat at its next session.":
		"S'il répond qu'il ne peut pas, redémarrez-le : un agent reçoit le chat à sa prochaine session.",
	"Delete this message?": "Supprimer ce message ?",
	"Message deleted.": "Message supprimé.",
	// Journal
	Journal: "Journal",
	"What the Protect rules did": "Ce que les règles Protect ont fait",
	"Each action of your agent that a rule blocked, sent to you for confirmation or, in audit mode, only noted. To follow your agent, not as proof: an agent could change this journal.":
		"Chaque action de votre agent qu'une règle a bloquée, soumise à votre confirmation ou, en mode audit, seulement notée. Pour suivre votre agent, pas comme preuve : un agent pourrait modifier ce journal.",
	"A cloud thread set up to copy its journal leaves a <code>.jsonl</code> file in your project's files: download it, name it after the thread, then import it here.":
		"Un fil cloud réglé pour copier son journal laisse un fichier <code>.jsonl</code> dans les fichiers de votre projet : téléchargez-le, donnez-lui le nom du fil, puis importez-le ici.",
	"Import a thread's journal": "Importer le journal d'un fil",
	"Remove the imported journals": "Retirer les journaux importés",
	"Nothing noted yet": "Rien de noté pour l'instant",
	"Nothing to do here: this page fills in when your agent tries an action that a rule watches, such as reading a <code>.env</code> file.":
		"Vous n'avez rien à faire : cette page se remplit quand votre agent tente une action surveillée par une règle, comme lire un fichier <code>.env</code>.",
	Result: "Résultat",
	All: "Tous",
	Blocked: "Bloquée",
	"Confirmation asked": "Confirmation demandée",
	"Only noted": "Seulement notée",
	"a command (its text stays in the thread)":
		"une commande (son texte reste dans le fil)",
	"Thread or project": "Fil ou projet",
	Rule: "Règle",
	Target: "Cible",
	"No action matches.": "Aucune action ne correspond.",
	"too big, 1 MB at most": "trop gros, 1 Mo au plus",
	"{added} actions imported, {known} already there, {refused} unreadable lines left out.":
		"Actions importées : {added}. Déjà présentes : {known}. Lignes illisibles ignorées : {refused}.",
	"Remove the imported journals?": "Retirer les journaux importés ?",
	"Their files in your project stay: you can import them again.":
		"Leurs fichiers restent dans votre projet : vous pourrez les importer à nouveau.",
	"Imported journals removed.": "Journaux importés retirés.",
	"This file is not a Free-Context journal.":
		"Ce fichier n'est pas un journal de Free-Context.",
	"Copy the journal to this folder": "Copier le journal dans ce dossier",
	"For a machine that does not last, such as a cloud thread: one file per session, without the text of the commands. Empty: no copy.":
		"Pour une machine qui ne dure pas, comme un fil cloud : un fichier par session, sans le texte des commandes. Vide : pas de copie.",
	// Settings sub-tabs
	General: "Général",
	"Search and web": "Recherche et web",
	Security: "Sécurité",
	"Data: {folder}": "Données : {folder}",
	"Could not read: {files}": "Lecture impossible : {files}",
	"Error {status}": "Erreur {status}",
	"No data yet.": "Pas encore de données.",
	never: "jamais",

	// Home
	"Welcome to Free-Context": "Bienvenue dans Free-Context",
	"Nothing to do here: this page fills in by itself as your agent works with Free-Context.":
		"Rien à faire ici : cette page se remplit toute seule quand votre agent travaille avec Free-Context.",
	"Kept out of context per day": "Gardé hors du contexte par jour",
	"By tool": "Par outil",
	"Gateway: requests per day and model":
		"Passerelle : requêtes par jour et par modèle",
	"Indexed sources": "Sources indexées",
	"Recent sessions": "Sessions récentes",
	"kept out of context": "gardés hors du contexte",
	"less text in the outputs handled by Free-Context":
		"de texte en moins dans les sorties passées par Free-Context",
	"These figures are only about the outputs that went through Free-Context, not the whole context of your agent. An output of 30,000 characters or more counts for nothing: Claude Code shortens it by itself.":
		"Ces chiffres portent seulement sur les sorties passées par Free-Context, pas sur tout le contexte de votre agent. Une sortie de 30 000 caractères ou plus ne compte pas : Claude Code la raccourcit déjà lui-même.",
	"The estimate for whole sessions is in the Context tab.":
		"L'estimation pour des sessions entières est dans l'onglet Contexte.",
	"tokens saved (estimate)": "tokens économisés (estimation)",
	"saved at {model}'s input price (estimate)":
		"économisés au prix d'entrée de {model} (estimation)",
	"$ saved: add model prices in Settings":
		"$ économisés : ajoutez les prix des modèles dans Réglages",
	"spent through the gateway (estimate)":
		"dépensés via la passerelle (estimation)",
	Day: "Jour",
	Calls: "Appels",
	Saved: "Économisé",
	Tool: "Outil",
	Produced: "Produit",
	Returned: "Renvoyé",
	Model: "Modèle",
	Requests: "Requêtes",
	"Input tokens": "Tokens en entrée",
	"Output tokens": "Tokens en sortie",
	Cost: "Coût",
	"no price": "pas de prix",
	Source: "Source",
	Chunks: "Morceaux",
	Indexed: "Indexé",
	Expires: "Expire",
	Delete: "Supprimer",
	Session: "Session",
	Events: "Événements",
	"Last activity": "Dernière activité",
	"Delete the indexed source {name}?": "Supprimer la source indexée {name} ?",
	"Source deleted.": "Source supprimée.",

	// Team
	"Gateway accounts": "Comptes de la passerelle",
	'Each developer sends their token in the <code>x-free-context-token</code> header. Accounts are only checked when <code>"auth": "required"</code> in the gateway settings.':
		'Chaque développeur envoie son jeton dans l\'en-tête <code>x-free-context-token</code>. Les comptes ne sont vérifiés que si <code>"auth": "required"</code> dans les réglages de la passerelle.',
	"Team accounts are off": "Les comptes d'équipe sont désactivés",
	'The gateway accepts everyone without a token. To give each developer an account: set "Accounts" to "required" in the gateway settings, save, then restart the gateway. From then on, each request needs a token, yours too: create the accounts here.':
		"La passerelle accepte tout le monde sans jeton. Pour donner un compte à chaque développeur : mettez « Comptes » sur « required » dans les réglages de la passerelle, enregistrez, puis redémarrez la passerelle. Ensuite, chaque requête a besoin d'un jeton, les vôtres aussi : créez les comptes ici.",
	"Open the gateway settings": "Ouvrir les réglages de la passerelle",
	Name: "Nom",
	Add: "Ajouter",
	Role: "Rôle",
	Created: "Créé",
	"Token last used": "Dernière utilisation du jeton",
	"Remove {name}?": "Retirer {name} ?",
	"Their token stops working at once.":
		"Son jeton cesse de marcher tout de suite.",
	Remove: "Retirer",
	"Account removed.": "Compte retiré.",
	"Token for {name} (shown only once, copy it now):":
		"Jeton de {name} (affiché une seule fois, copiez-le maintenant) :",
	"Account created.": "Compte créé.",

	// Memory
	"Personal notes": "Notes personnelles",
	"No note yet": "Pas encore de note",
	"Ask your agent to save one, for example:":
		"Demandez à votre agent d'en enregistrer une, par exemple :",
	"Save a personal note with Free-Context: in this project, the tests run with npm test.":
		"Enregistre une note personnelle avec Free-Context : dans ce projet, les tests se lancent avec npm test.",
	"The note then shows up here, and your agent finds it again in its next sessions on this project.":
		"La note apparaît ensuite ici, et votre agent la retrouve à ses prochaines sessions sur ce projet.",
	"Notes saved with <code>memory_save</code> on this machine, all projects. Team notes are in each project's <code>.free-context/memory.jsonl</code>, managed with git.":
		"Notes enregistrées avec <code>memory_save</code> sur cette machine, tous projets confondus. Les notes d'équipe sont dans le <code>.free-context/memory.jsonl</code> de chaque projet, gérées avec git.",
	Note: "Note",
	"Free-Context {version} is up to date ({channel} channel).":
		"Free-Context {version} est à jour (canal {channel}).",
	"Free-Context {latest} is available (you have {version}): run free-context update.":
		"Free-Context {latest} est disponible (vous avez {version}) : lancez free-context update.",
	"Free-Context updated from {version} to {latest}: restart your agent (and the dashboard) to use it.":
		"Free-Context mis à jour de {version} vers {latest} : redémarrez votre agent (et le dashboard) pour l'utiliser.",
	"Free-Context {latest} is available (you have {version}, built from source): run the install script again.":
		"Free-Context {latest} est disponible (vous avez {version}, compilé depuis les sources) : relancez le script d'installation.",
	"Built from source: run the install script again to update.":
		"Compilé depuis les sources : relancez le script d'installation pour mettre à jour.",
	"Critical security update installed (you still run {version}): restart your agent (and the dashboard) to use it.":
		"Mise à jour de sécurité critique installée (la version {version} tourne encore) : redémarrez votre agent (et le dashboard) pour l'utiliser.",
	"Free-Context {version} has a critical security flaw, fixed in {latest}: run free-context update, or the install script again if it was built from source.":
		"Free-Context {version} a une faille de sécurité critique, corrigée dans la {latest} : lancez free-context update, ou relancez le script d'installation si vous l'avez compilé.",
	"Team server:": "Serveur d'équipe :",
	"Built from {source}.": "Compilé depuis {source}.",
	// Settings: the About panel
	About: "À propos",
	"The Free-Context of this machine.": "Le Free-Context de cette machine.",
	"The Free-Context of this team server.":
		"Le Free-Context de ce serveur d'équipe.",
	Version: "Version",
	Installation: "Installation",
	"Published binary": "Binaire publié",
	"Built from {source}": "Compilé depuis {source}",
	"Run from the source code": "Lancé depuis le code source",
	"This machine only": "Cette machine seulement",
	"Light client of {server}": "Client léger de {server}",
	"Team server": "Serveur d'équipe",
	"Update channel": "Canal de mise à jour",
	"Automatic updates": "Mises à jour automatiques",
	Yes: "Oui",
	No: "Non",
	System: "Système",
	Program: "Programme",
	Data: "Données",
	Links: "Liens",
	"Source code": "Code source",
	"Release notes": "Notes de version",
	"Report a problem": "Signaler un problème",
	"No binary is published for this system.":
		"Aucun binaire n'est publié pour ce système.",
	"{latest} has no binary for this system yet: try again later.":
		"{latest} n'a pas encore de binaire pour ce système : réessayez plus tard.",
	"{latest} has no checksum for this system yet: try again later.":
		"{latest} n'a pas encore d'empreinte pour ce système : réessayez plus tard.",
	"Delete this note?": "Supprimer cette note ?",
	"Note deleted.": "Note supprimée.",

	// Code
	"Indexed projects": "Projets indexés",
	"Projects are indexed when the agent uses <code>code_context</code>, <code>code_impact</code>, <code>code_search</code> or <code>code_changes</code>: only changed files are read again.":
		"Les projets sont indexés quand l'agent utilise <code>code_context</code>, <code>code_impact</code>, <code>code_search</code> ou <code>code_changes</code> : seuls les fichiers modifiés sont relus.",
	"No project yet": "Pas encore de projet",
	"Open your agent in a project in TypeScript, JavaScript or Python, then ask it for example:":
		"Ouvrez votre agent dans un projet en TypeScript, JavaScript ou Python, puis demandez-lui par exemple :",
	"With Free-Context's code_search, find the main functions of this project.":
		"Avec le code_search de Free-Context, trouve les fonctions principales de ce projet.",
	"The project then shows up here, with a search for its symbols.":
		"Le projet apparaît ensuite ici, avec une recherche de ses symboles.",
	"The code is indexed on each developer's machine, never on the team server: open the dashboard of your own machine to see it.":
		"Le code est indexé sur la machine de chaque développeur, jamais sur le serveur d'équipe : ouvrez le dashboard de votre propre machine pour le voir.",
	"Find a symbol": "Trouver un symbole",
	Project: "Projet",
	Words: "Mots",
	Search: "Chercher",
	Files: "Fichiers",
	Symbols: "Symboles",
	"Up to date at": "À jour le",
	Kind: "Type",
	Symbol: "Symbole",
	Where: "Où",
	"First 50 matches: add a word to narrow.":
		"Les 50 premiers résultats : ajoutez un mot pour affiner.",

	// Skills
	"A skill is a set of instructions for your agent. It first reads “When to use it”, then opens the rest only if the task matches.":
		"Un skill est un mode d'emploi pour votre agent. Il lit d'abord « Quand l'utiliser », puis ouvre le reste seulement si la tâche correspond.",
	"No skill yet": "Aucun skill pour l'instant",
	"For example “deploy-checklist”: the steps to follow before each release.":
		"Exemple : « deploy-checklist », les étapes à suivre avant chaque mise en production.",
	"1. Name it": "1. Nommez-le",
	"A short name, such as deploy-checklist.":
		"Un nom court, comme deploy-checklist.",
	"2. Say when to use it": "2. Dites quand l'utiliser",
	"One sentence, which the agent always sees.":
		"Une phrase que l'agent voit à chaque fois.",
	"3. Write the steps": "3. Écrivez les étapes",
	"The agent follows them when the task matches.":
		"L'agent les suit quand la tâche correspond.",
	"Import a .zip": "Importer un .zip",
	"← All skills": "← Tous les skills",
	"Short, in lowercase, with hyphens.":
		"Court, en minuscules, avec des tirets.",
	"When to use it": "Quand l'utiliser",
	"One sentence. It is what makes the agent open this skill.":
		"Une phrase. C'est elle qui décide l'agent à ouvrir ce skill.",
	Content: "Contenu",
	"The instructions, and the text files the agent opens when needed (50 at most, 100 KB each, 1 MB in all).":
		"Les instructions, et les fichiers texte que l'agent ouvre au besoin (50 au plus, 100 Ko chacun, 1 Mo en tout).",
	"+ Add a file": "+ Ajouter un fichier",
	"Delete this file": "Supprimer ce fichier",
	Cancel: "Annuler",
	"Delete the skill": "Supprimer le skill",
	"+ New skill": "+ Nouveau skill",
	"Create my first skill": "Créer mon premier skill",
	Open: "Ouvrir",
	"Open {name}": "Ouvrir {name}",
	"Before putting a version into production.":
		"Avant de mettre une version en production.",
	"Imported skill": "Skill importé",
	"Create the skill": "Créer le skill",
	"1. Run the tests.\n2. Change the version number.\n3. Publish, then check.":
		"1. Lancer les tests.\n2. Mettre à jour le numéro de version.\n3. Publier, puis vérifier.",
	"Instructions (SKILL.md)": "Instructions (SKILL.md)",
	"Nothing is saved before this button.":
		"Rien n'est enregistré avant ce bouton.",
	"Changes not saved yet.": "Modifications pas encore enregistrées.",
	"Leave without saving your changes?":
		"Quitter sans enregistrer vos modifications ?",
	Leave: "Quitter",
	"This .zip is too big: 2 MB at most.":
		"Ce .zip est trop gros : 2 Mo au plus.",
	"From {file}: the instructions and {n} files. Check them, then create the skill.":
		"Depuis {file} : les instructions et {n} fichiers. Vérifiez, puis créez le skill.",
	"Delete the file {name}?": "Supprimer le fichier {name} ?",
	"It is really deleted when you save the skill.":
		"Il le sera vraiment quand vous enregistrerez le skill.",
	"This .zip file cannot be read: it is damaged, or of a kind not supported.":
		"Ce fichier .zip est illisible : il est abîmé, ou d'un type non pris en charge.",
	"This .zip has no SKILL.md.": "Ce .zip n'a pas de SKILL.md.",
	"This .zip holds several skills: import them one by one.":
		"Ce .zip contient plusieurs skills : importez-les un par un.",
	"{path}: leads out of the .zip.": "{path} : mène en dehors du .zip.",
	"{path}: a link, not a file.": "{path} : un lien, pas un fichier.",
	"This .zip is protected by a password.":
		"Ce .zip est protégé par un mot de passe.",
	"No skill yet: an admin of the team can add some.":
		"Aucun skill pour l'instant : un admin de l'équipe peut en ajouter.",
	"Hidden files left out: {n}.": "Fichiers cachés laissés de côté : {n}.",
	"Replace the skill {name}?": "Remplacer le skill {name} ?",
	"It already exists: all its files are replaced.":
		"Il existe déjà : tous ses fichiers seront remplacés.",
	"{path}: a file path uses letters, digits, dots, hyphens and underscores, with at most 3 folders, e.g. references/api.md.":
		"{path} : un chemin de fichier utilise des lettres, chiffres, points, tirets et tirets bas, avec 3 dossiers au plus, ex. references/api.md.",
	"{path}: a file must stay under 100 KB.":
		"{path} : un fichier doit faire moins de 100 Ko.",
	"{path}: not a text file.": "{path} : ce n'est pas un fichier texte.",
	"{path}: seems to contain a secret ({secret}).":
		"{path} : semble contenir un secret ({secret}).",
	"{path}: given twice.": "{path} : donné deux fois.",
	"A skill holds at most 50 files.": "Un skill contient au plus 50 fichiers.",
	"A skill and its files must stay under 1 MB in all.":
		"Un skill et ses fichiers doivent faire moins de 1 Mo en tout.",
	"A skill must stay under 100 KB: link to longer documents.":
		"Un skill doit faire moins de 100 Ko : mettez un lien vers les documents plus longs.",
	"A skill name uses lowercase letters, digits and hyphens (at most 64), e.g. deploy-checklist.":
		"Un nom de skill utilise des minuscules, des chiffres et des tirets (64 au plus), ex. deploy-checklist.",
	'The file must start with a front matter whose name is "{name}":':
		'Le fichier doit commencer par un en-tête dont le nom (name) est "{name}" :',
	"The front matter needs a description: it is what tells the agent when to use the skill.":
		"L'en-tête a besoin d'une description : c'est elle qui dit à l'agent quand utiliser le skill.",
	"The description must stay under 1024 characters.":
		"La description doit faire moins de 1024 caractères.",
	"The skill seems to contain a secret ({secret}).":
		"Le skill semble contenir un secret ({secret}).",
	"The skill {name} already exists.": "Le skill {name} existe déjà.",
	"New skill": "Nouveau skill",
	Save: "Enregistrer",
	Enabled: "Activé",
	Disabled: "Désactivé",
	"Skill updated.": "Skill mis à jour.",
	"Delete the skill {name}?": "Supprimer le skill {name} ?",
	"Skill deleted.": "Skill supprimé.",
	"Skill {name} saved.": "Skill {name} enregistré.",

	// Marketplace
	"Go back to this version": "Revenir à cette version",
	"My skills": "Mes skills",
	Marketplace: "Marketplace",
	"The marketplace is not loaded yet": "Le marketplace n'est pas encore chargé",
	"Free-Context could not read the repositories on GitHub. The skills already installed keep working.":
		"Free-Context n'a pas pu lire les dépôts sur GitHub. Les skills déjà installés marchent toujours.",
	"Try again": "Réessayer",
	"Add a repository": "Ajouter un dépôt",
	"Look for updates": "Chercher les mises à jour",
	"Its new versions will install <b>by themselves</b>, 3 days after Free-Context sees them.":
		"Ses nouvelles versions s'installeront <b>toutes seules</b>, 3 jours après que Free-Context les a vues.",
	"A skill gives orders to your agent. Do this only if you know the author.":
		"Un skill donne des ordres à votre agent. Faites-le seulement si vous connaissez l'auteur.",
	"A new or changed script, a new site or package, or hidden characters are always shown to you first. You can take this back at any time.":
		"Un script nouveau ou modifié, un nouveau site, un nouveau paquet ou des caractères cachés vous sont toujours montrés avant. Vous pouvez revenir en arrière quand vous voulez.",
	"Type the repository's name to confirm":
		"Écrivez le nom du dépôt pour confirmer",
	"Mark as verified": "Marquer comme vérifié",
	"Write the repository as github:owner/repo, e.g. github:Capitaine-steeve78/free-context.":
		"Écrivez le dépôt sous la forme github:pseudo/depot, ex. github:Capitaine-steeve78/free-context.",
	"{repo} is already in the list.": "{repo} est déjà dans la liste.",
	"GitHub has no public repository of that name.":
		"GitHub n'a aucun dépôt public de ce nom.",
	"{repo} is empty.": "{repo} est vide.",
	"Another repository has taken this name: nothing more is read from it. Remove it, then add it again if you trust the new one.":
		"Un autre dépôt a pris ce nom : plus rien n'y est lu. Retirez-le, puis ajoutez-le de nouveau si vous faites confiance au nouveau.",
	"{repo} has not been read yet: try again later.":
		"{repo} n'a pas encore été lu : réessayez plus tard.",
	"This repository holds more than 300 skills.":
		"Ce dépôt contient plus de 300 skills.",
	"The skills of this repository are too big: over 30 MB.":
		"Les skills de ce dépôt sont trop gros : plus de 30 Mo.",
	"Too big: over {size} MB.": "Trop gros : plus de {size} Mo.",
	'Another skill of this repository is named "{name}".':
		"Un autre skill de ce dépôt s'appelle « {name} ».",
	"GitHub limits the number of requests: try again later.":
		"GitHub limite le nombre de demandes : réessayez plus tard.",
	"GitHub cannot be reached.": "GitHub est injoignable.",
	"GitHub answered {status}.": "GitHub a répondu {status}.",
	"This skill has just changed: read it again.":
		"Ce skill vient de changer : relisez-le.",
	"The skill {name} is blocked: {reason}":
		"Le skill {name} est bloqué : {reason}",
	"This version is no longer kept.": "Cette version n'est plus gardée.",
	"Type the repository's name to confirm.":
		"Écrivez le nom du dépôt pour confirmer.",
	"1 update waits for your agreement.": "1 mise à jour attend votre accord.",
	"{n} updates wait for your agreement.":
		"{n} mises à jour attendent votre accord.",
	"See what changes": "Voir ce qui change",
	"See the update": "Voir la mise à jour",
	"Given with Free-Context": "Fourni avec Free-Context",
	"version of {date}": "version du {date}",
	"Blocked: {reason}": "Bloqué : {reason}",
	"changed here, no longer updates by itself":
		"modifié ici, ne se met plus à jour tout seul",
	"update ready": "mise à jour prête",
	"updates by itself on {date}": "se mettra à jour tout seul le {date}",
	"✓ Verified by Free-Context": "✓ Vérifié par Free-Context",
	"✓ Verified by you": "✓ Vérifié par vous",
	"✓ Verified by an admin": "✓ Vérifié par un admin",
	"Not verified": "Non vérifié",
	"Search a skill": "Chercher un skill",
	"No skill with these words.": "Aucun skill avec ces mots.",
	"See less": "Voir moins",
	"See more ({n})": "Voir plus ({n})",
	"Remove my verification": "Retirer ma vérification",
	"Remove the repository": "Retirer le dépôt",
	"Other skills are in: {repos}. Add these repositories to get them.":
		"D'autres skills sont dans : {repos}. Ajoutez ces dépôts pour les avoir.",
	"Skills refused: {n}": "Skills refusés : {n}",
	"{n} tokens / session": "{n} tokens / session",
	Install: "Installer",
	"Mark {repo} as verified?": "Marquer {repo} comme vérifié ?",
	"Repository verified.": "Dépôt vérifié.",
	"The repositories are up to date.": "Les dépôts ont été relus.",
	"new file": "nouveau",
	"deleted file": "supprimé",
	"scripts: {files}": "des scripts : {files}",
	"sites or packages it names: {sites}": "des sites ou paquets cités : {sites}",
	"hidden characters, written as ⟨U+…⟩, in: {files}":
		"des caractères cachés, écrits ⟨U+…⟩, dans : {files}",
	"installed version {from} ({date}) · new version {to}":
		"version installée {from} ({date}) · nouvelle version {to}",
	"version {to}": "version {to}",
	"Here is what changes.": "Voici ce qui change.",
	"Your agent will follow what this skill says: read it before installing it.":
		"Votre agent suivra ce que dit ce skill : lisez-le avant de l'installer.",
	"Look closely at:": "À regarder de près :",
	"You changed this skill: installing this version replaces your text, which stays in the previous versions.":
		"Vous avez modifié ce skill : installer cette version remplace votre texte, qui reste dans les versions précédentes.",
	"You already have another skill of this name: this one takes its place, and the other stays in the previous versions.":
		"Vous avez déjà un autre skill de ce nom : celui-ci prend sa place, et l'autre reste dans les versions précédentes.",
	Replace: "Remplacer",
	"Install this version": "Installer cette version",
	"Skip this version": "Ignorer cette version",
	"Previous versions ({n})": "Versions précédentes ({n})",
	"Written here": "Écrit ici",
	"What has changed since:": "Ce qui a changé depuis :",
	"Skill {name} installed. Your agent sees it at its next session.":
		"Skill {name} installé. Votre agent le verra à sa prochaine session.",
	"Version skipped: only a newer one will be shown.":
		"Version ignorée : seule une plus récente sera proposée.",
	"The skill {name} is back to its previous version.":
		"Le skill {name} est revenu à sa version précédente.",
	"Verification removed: its updates now wait for your agreement.":
		"Vérification retirée : ses mises à jour attendent maintenant votre accord.",
	"Let the skills of {repo} update by themselves?":
		"Laisser les skills de {repo} se mettre à jour tout seuls ?",
	"This repository is not verified. Each new version will install 3 days after it comes out.":
		"Ce dépôt n'est pas vérifié. Chaque nouvelle version s'installera 3 jours après sa sortie.",
	"Turn on": "Activer",
	"Automatic updates on.": "Mises à jour auto activées.",
	"Automatic updates off.": "Mises à jour auto désactivées.",
	"Its skills stay installed, without updates.":
		"Ses skills restent installés, sans mises à jour.",
	"Repository removed.": "Dépôt retiré.",
	"Repository added: choose its skills below.":
		"Dépôt ajouté : choisissez ses skills ci-dessous.",

	Charts: "Graphiques",
	"Nothing to show yet": "Rien à afficher pour l'instant",
	"You only have to wait: the charts fill in by themselves as your agent works with Free-Context.":
		"Il suffit d'attendre : les graphiques se remplissent tout seuls quand votre agent travaille avec Free-Context.",
	"Tokens saved per day": "Tokens économisés par jour",
	"Saved per tool": "Économies par outil",
	"Gateway cost per model": "Coût de la passerelle par modèle",
	"Gateway cost per team member":
		"Coût de la passerelle par membre de l'équipe",
	"no account": "sans compte",
	"Search a model": "Chercher un modèle",
	"Sign in": "Se connecter",
	"Dashboard on the server": "Dashboard sur le serveur",
	"The team server's own dashboard (port 8788), where everyone signs in with their own team token. Off by default; applies at the next start.":
		"Le dashboard du serveur d'équipe lui-même (port 8788), où chacun se connecte avec son propre jeton d'équipe. Désactivé par défaut ; s'applique au prochain démarrage.",
	"Sign out": "Se déconnecter",
	Token: "Jeton",
	"Use your own team token (fc_…), the one your admin gave you. It is kept in a cookie for 12 hours, never in the address.":
		"Utilisez votre propre jeton d'équipe (fc_…), celui que votre admin vous a donné. Il est gardé 12 heures dans un cookie, jamais dans l'adresse.",
	"Team server {server}, signed in as {name} ({role}).":
		"Serveur d'équipe {server}, connecté en tant que {name} ({role}).",
	"Team server, signed in as {name} ({role}).":
		"Serveur d'équipe, connecté en tant que {name} ({role}).",
	admin: "admin",
	member: "membre",
	"Your notes saved with <code>memory_save</code> on the team server, all projects. Team notes are shared by everyone.":
		"Vos notes enregistrées avec <code>memory_save</code> sur le serveur d'équipe, tous projets confondus. Les notes d'équipe sont partagées par tous.",
	"Sign in with your token.": "Connectez-vous avec votre jeton.",
	"Unknown token.": "Jeton inconnu.",
	"Too many wrong tokens: try again in 15 minutes.":
		"Trop de jetons faux : réessayez dans 15 minutes.",
	"The administration of this server is only open from its local network.":
		"L'administration de ce serveur n'est ouverte que depuis son réseau local.",
	"Only an admin of the team server can see or change this.":
		"Seul un admin du serveur d'équipe peut voir ou changer ceci.",
	"The team server {server} does not answer: {error}":
		"Le serveur d'équipe {server} ne répond pas : {error}",
	"The team server {server} is older than this machine: update it to see its data here.":
		"Le serveur d'équipe {server} est plus ancien que cette machine : mettez-le à jour pour voir ses données ici.",
	"model name": "nom du modèle",
	"Back to the shipped price": "Revenir au prix livré",
	"+ Add a model": "+ Ajouter un modèle",
	Other: "Autres",
	"All prices in dollars per million tokens. Changed prices are marked; ↺ puts back the shipped one, ▸ shows the prices for long prompts.":
		"Tous les prix sont en dollars par million de tokens. Les prix modifiés sont repérés ; ↺ remet le prix livré, ▸ montre les prix des longs prompts.",
	"Cache write 5 min": "Cache écrit 5 min",
	"Cache write 1 h": "Cache écrit 1 h",
	"Installing the update…": "Installation de la mise à jour…",
	"Update installed: the dashboard restarts…":
		"Mise à jour installée : le dashboard redémarre…",
	"The dashboard could not restart with the version installed: stop it, then start it again.":
		"Le dashboard n'a pas pu redémarrer avec la version installée : arrêtez-le, puis relancez-le.",
	"The dashboard restarted. Copy the token shown, then reload this page.":
		"Le dashboard a redémarré. Copiez le jeton affiché, puis rechargez cette page.",
	"The dashboard restarted. This page reloads once what you are writing is saved.":
		"Le dashboard a redémarré. Cette page se rechargera quand ce que vous écrivez sera enregistré.",
	"Reload now": "Recharger maintenant",
	"The dashboard now runs version {version}. Restart your agent so that it uses it too.":
		"Le dashboard utilise maintenant la version {version}. Redémarrez votre agent pour qu'il l'utilise aussi.",
	"Version {latest} is available.": "La version {latest} est disponible.",
	"Highest day: {value}": "Jour le plus haut : {value}",

	// Settings: common
	"Each section is saved on its own, after a check: a wrong value is refused and nothing changes.":
		"Chaque section s'enregistre à part, après vérification : une valeur incorrecte est refusée et rien ne change.",
	Language: "Langue",
	"The language of this dashboard, in this browser. By default, the browser's language.":
		"La langue de ce dashboard, dans ce navigateur. Par défaut, celle du navigateur.",
	"+ Add": "+ Ajouter",
	name: "nom",
	'This file is not valid JSON: fix it under "Edit the file" below.':
		"Ce fichier n'est pas du JSON valide : corrigez-le dans « Modifier le fichier » plus bas.",
	"Save the file": "Enregistrer le fichier",
	"Not valid JSON: {error}": "JSON invalide : {error}",
	"Takes effect: {when}": "Prend effet : {when}",
	"Edit the file ({file})": "Modifier le fichier ({file})",
	"Default rules (always on, weakest level)":
		"Règles par défaut (toujours actives, niveau le plus faible)",
	"{title}: saved. Takes effect: {when}":
		"{title} : enregistré. Prend effet : {when}",
	"{title}: not saved. {error}": "{title} : non enregistré. {error}",

	// Settings: sections
	Updates: "Mises à jour",
	"How Free-Context keeps itself up to date.":
		"Comment Free-Context se tient à jour.",
	"Installed: Free-Context {version}.": "Installé : Free-Context {version}.",
	"Check for updates": "Chercher une mise à jour",
	"Update now": "Mettre à jour maintenant",
	"Checking…": "Recherche…",
	"Earlier versions": "Versions précédentes",
	"The last 3 versions replaced are kept. Going back to one keeps your data, and only a version newer than the one you leave then installs itself.":
		"Les 3 dernières versions remplacées sont gardées. Revenir à l'une d'elles garde vos données, et seule une version plus récente que celle que vous quittez s'installera ensuite toute seule.",
	"None yet: the next update will keep the version it replaces.":
		"Aucune pour l'instant : la prochaine mise à jour gardera la version qu'elle remplace.",
	"Go back to {version}": "Revenir à la {version}",
	"Go back to Free-Context {version}?": "Revenir à Free-Context {version} ?",
	"Your data is kept. Restart your agent afterwards to use this version.":
		"Vos données sont gardées. Redémarrez ensuite votre agent pour utiliser cette version.",
	"replaced on {date}": "remplacée le {date}",
	"Known critical security flaw": "Faille de sécurité critique connue",
	"Free-Context went back from {version} to {latest}: restart your agent (and the dashboard) to use it.":
		"Free-Context est revenu de la {version} à la {latest} : redémarrez votre agent (et le tableau de bord) pour l'utiliser.",
	"Built from source: run the install script with the version you want.":
		"Compilé depuis le code source : relancez le script d'installation avec la version voulue.",
	"Version {version} is not kept on this machine.":
		"La version {version} n'est pas gardée sur cette machine.",
	"The kept file of version {version} is damaged: nothing was changed.":
		"Le fichier gardé de la version {version} est abîmé : rien n'a été changé.",
	"An update is being installed: wait for it.":
		"Une mise à jour est en cours d'installation : attendez la fin.",
	"Version {version} has a known critical security flaw.":
		"La version {version} a une faille de sécurité critique connue.",
	"Dev mode": "Mode dev",
	"To find a bug in Free-Context: writes everything it does in the file debug.log of its data folder. This file is never sent to anyone.":
		"Pour trouver un bug dans Free-Context : écrit tout ce qu'il fait dans le fichier debug.log de son dossier de données. Ce fichier n'est jamais envoyé à qui que ce soit.",
	"Turn on dev mode": "Activer le mode dev",
	"The log holds what agents ask and part of what they get. Tokens, keys and passwords of known shapes are masked, but read it before you share it. 10 MB at most: the oldest lines go first. Turning it off keeps the file.":
		"Le journal contient ce que les agents demandent et une partie de ce qu'ils reçoivent. Les jetons, clés et mots de passe de forme connue sont masqués, mais relisez-le avant de le partager. 10 Mo au maximum : les lignes les plus anciennes partent en premier. Le désactiver garde le fichier.",
	"At once.": "Tout de suite.",
	"Search by meaning": "Recherche par le sens",
	Resources: "Ressources",
	"At the next MCP server start.": "Au prochain démarrage du serveur MCP.",
	"How much of this machine Free-Context may use.":
		"Quelle part de cette machine Free-Context peut utiliser.",
	"Cores for search by meaning": "Cœurs pour la recherche par le sens",
	"Each core runs the model in a process of its own, below the priority of your programs, with about 500 MB while it computes. Empty: 1, or 2 on a machine with at least 4 cores and 2 GB free. They stop after 5 idle minutes.":
		"Chaque cœur fait tourner le modèle dans son propre processus, sous la priorité de vos programmes, avec environ 500 Mo pendant le calcul. Vide : 1, ou 2 sur une machine d'au moins 4 cœurs avec 2 Go libres. Ils s'arrêtent après 5 minutes sans travail.",
	"Now: {count} core(s) for search by meaning.":
		"En ce moment : {count} cœur(s) pour la recherche par le sens.",
	"Lets a search find text that says the same thing with other words, or in another language.":
		"Permet à une recherche de trouver un texte qui dit la même chose avec d'autres mots, ou dans une autre langue.",
	Sandbox: "Sandbox",
	"What the code the agent runs with ctx_execute may reach on this machine.":
		"Ce que le code lancé par l'agent avec ctx_execute peut atteindre sur cette machine.",
	"Protect rules": "Règles Protect",
	"Your own rules to block, or ask before, risky actions of the agent. The project's team rules come on top.":
		"Vos propres règles pour bloquer les actions risquées de l'agent, ou demander avant. Les règles d'équipe du projet s'y ajoutent.",
	"Model prices": "Prix des modèles",
	'Dollars per million tokens, to show what was saved and spent. The first model is used for the "$ saved" card.':
		"Dollars par million de tokens, pour montrer ce qui a été économisé et dépensé. Le premier modèle sert à la carte « $ économisés ».",
	'Model of the "$ saved" card': "Modèle de la carte « $ économisés »",
	Gateway: "Passerelle",
	"The proxy between your agents and the model's API: accounts, limits, and shorter tool results.":
		"Le relais entre vos agents et l'API du modèle : comptes, limites, et résultats d'outils raccourcis.",
	"Remote access": "Accès distant",
	"Whether Claude.ai and the mobile apps may use this server, through a connector, and what may be done from afar.":
		"Si Claude.ai et les applis mobiles peuvent utiliser ce serveur, via un connecteur, et ce qui est permis à distance.",
	"Administration from the local network only":
		"Administration depuis le réseau local seulement",
	"No web tools for connectors": "Pas d'outils web pour les connecteurs",
	"Indexed text per account (MB)": "Texte indexé par compte (Mo)",
	"From elsewhere, an admin's token only gives the rights of a member. A proxy or a tunnel must say who it speaks for: see docs/team-server.md.":
		"Depuis l'extérieur, le jeton d'un admin ne donne que les droits d'un membre. Un proxy ou un tunnel doit dire pour qui il parle : voir docs/team-server.md.",
	"Claude.ai and the other connectors no longer get ctx_fetch_and_index and ctx_crawl. The light client keeps them.":
		"Claude.ai et les autres connecteurs n'ont plus ctx_fetch_and_index ni ctx_crawl. Le client léger les garde.",
	"Beyond it, nothing more is indexed for that account. It takes about ten times as much on the disk. Empty: 200.":
		"Au-delà, plus rien n'est indexé pour ce compte. Le texte prend environ dix fois plus de place sur le disque. Vide : 200.",
	"Web pages (team server)": "Pages web (serveur d'équipe)",
	"How the team server reads the web pages the agent asks for.":
		"Comment le serveur d'équipe lit les pages web que l'agent demande.",

	// Settings: field names
	Channel: "Canal",
	"Update automatically": "Mettre à jour automatiquement",
	"Let the agent update": "Laisser l'agent mettre à jour",
	"The agent can install the newest version with ctx_update, when you ask it to. It then asks you before restarting.":
		"L'agent peut installer la dernière version avec ctx_update, quand vous le lui demandez. Il vous demande ensuite avant de redémarrer.",
	Engine: "Moteur",
	"Ollama address": "Adresse d'Ollama",
	"Network access": "Accès au réseau",
	Isolation: "Isolation",
	"Docker images": "Images Docker",
	Mode: "Mode",
	Rules: "Règles",
	"Rule name": "Nom de la règle",
	"Applies to": "S'applique à",
	"Command matches": "Commande qui correspond à",
	"File matches": "Fichier qui correspond à",
	"Only outside the project": "Seulement hors du projet",
	Action: "Action",
	"Message for the agent": "Message pour l'agent",
	Input: "Entrée",
	Output: "Sortie",
	"Cache read": "Lecture du cache",
	"Long prompts": "Prompts longs",
	"Over (tokens)": "Au-delà de (tokens)",
	"Other prices for a request whose prompt, input and cache together, is over this many tokens: the whole request takes them. Empty: one price for every request.":
		"Autres prix pour une requête dont le prompt, entrée et cache ensemble, dépasse ce nombre de tokens : toute la requête les prend. Vide : un seul prix pour toutes les requêtes.",
	Accounts: "Comptes",
	"Monthly quota": "Quota mensuel",
	"Requests per month": "Requêtes par mois",
	"When reached": "Une fois atteint",
	"Extra requests allowed": "Requêtes en plus autorisées",
	"Requests per minute": "Requêtes par minute",
	"Shorten tool results over": "Raccourcir les résultats d'outils au-delà de",
	"Keep the activity for (days)": "Garder l'activité (jours)",
	"Allow remote access": "Autoriser l'accès distant",
	"Read pages": "Lire les pages",

	// Settings: help
	"stable: finished versions. prerelease: also test versions. main: the code in progress (update it with the install script).":
		"stable : les versions finies. prerelease : aussi les versions de test. main : le code en cours (mettez-le à jour avec le script d'installation).",
	"While Free-Context runs: a critical security update within 15 minutes, another version about an hour after its release. Off, critical updates are only announced.":
		"Pendant que Free-Context tourne : une mise à jour de sécurité critique en 15 minutes, une autre version environ une heure après sa sortie. Désactivé, les mises à jour critiques sont seulement annoncées.",
	"local: the model built into Free-Context. ollama: your own Ollama server. off: words only.":
		"local : le modèle intégré à Free-Context. ollama : votre propre serveur Ollama. off : les mots seulement.",
	"Only for ollama.": "Seulement pour ollama.",
	"Make the model on this machine": "Fabriquer le modèle sur cette machine",
	"Not ticked: the option is not enabled. The model comes ready from the Free-Context CDN; when the CDN does not have it, it can be made here instead (135 MB from Hugging Face, about a minute), or else searches use words only.":
		"Non coché : l'option n'est pas activée. Le modèle arrive prêt depuis le CDN de Free-Context ; quand le CDN ne l'a pas, il peut être fabriqué ici à la place (135 Mo depuis Hugging Face, environ une minute), sinon les recherches se font sur les mots seuls.",
	"Make the search model on this machine when the Free-Context CDN does not have it?":
		"Fabriquer le modèle de recherche sur cette machine quand le CDN de Free-Context ne l'a pas ?",
	"135 MB downloaded from Hugging Face, about a minute. Without it, search by meaning is not available: searches use words only.":
		"135 Mo téléchargés depuis Hugging Face, environ une minute. Sans lui, la recherche par le sens n'est pas disponible : les recherches se font sur les mots seuls.",
	"Make it here": "Le fabriquer ici",
	"Empty: the engine's default model.":
		"Vide : le modèle par défaut du moteur.",
	"Let that code use the internet and local servers.":
		"Laisser ce code utiliser internet et les serveurs locaux.",
	"auto: the best this system offers. off: a plain process, with your rights. docker: a throwaway container.":
		"auto : le mieux que ce système permet. off : un simple processus, avec vos droits. docker : un conteneur jetable.",
	"Only with docker: a language (python, shell…) and the image to run it in.":
		"Seulement avec docker : un langage (python, shell…) et l'image dans laquelle le lancer.",
	"enforce: rules apply. audit: nothing is blocked, what would have been is only recorded, to try rules out.":
		"enforce : les règles s'appliquent. audit : rien n'est bloqué, ce qui l'aurait été est seulement noté, pour essayer des règles.",
	"Shown when the rule blocks something.":
		"Affiché quand la règle bloque quelque chose.",
	"shell: commands. read_file, write_file: files. Empty: all of them.":
		"shell : les commandes. read_file, write_file : les fichiers. Vide : tout.",
	"A regular expression, e.g. git push .*--force":
		"Une expression régulière, par exemple git push .*--force",
	"A glob pattern, e.g. **/.env": "Un motif glob, par exemple **/.env",
	"The rule only counts for files outside the project.":
		"La règle ne compte que pour les fichiers hors du projet.",
	"deny: block. ask: the agent asks you first. allow: let it through, even if a weaker rule would block.":
		"deny : bloquer. ask : l'agent vous demande d'abord. allow : laisser passer, même si une règle plus faible bloquerait.",
	"required: each request needs a developer token (Team tab). off: anyone who can reach the gateway.":
		"required : chaque requête demande un jeton de développeur (onglet Équipe). off : quiconque peut joindre la passerelle.",
	"Empty: no quota.": "Vide : pas de quota.",
	"soft: only warn. hard: refuse beyond the quota plus the extra requests.":
		"soft : seulement prévenir. hard : refuser au-delà du quota et des requêtes en plus.",
	"Per developer. Empty: no limit.": "Par développeur. Vide : pas de limite.",
	"In bytes: longer tool results are shortened before the model reads them. Empty: never.":
		"En octets : les résultats d'outils plus longs sont raccourcis avant que le modèle les lise. Vide : jamais.",
	"Needs HTTPS and a team token: see docs/claude-ai-connector.md.":
		"Demande HTTPS et un jeton d'équipe : voir docs/claude-ai-connector.md.",
	"plain: the page as the site sends it. browser: opened in the server's Chrome or Edge, so pages built by JavaScript are read too (slower).":
		"plain : la page telle que le site l'envoie. browser : ouverte dans le Chrome ou l'Edge du serveur, pour lire aussi les pages construites en JavaScript (plus lent).",

	// Context tab and heavy sessions
	Context: "Contexte",
	"At each step, the model reads the whole session again. This is what it read in your latest Claude Code sessions on this machine (10 at most, without subagents): sizes only, never sent anywhere.":
		"À chaque étape, le modèle relit toute la session. Voici ce qu'il a lu dans vos dernières sessions Claude Code sur cette machine (10 au plus, sans les sous-agents) : des tailles seulement, jamais envoyées ailleurs.",
	"What the model reads": "Ce que le modèle lit",
	"What the latest session starts with":
		"Ce que contient le début de la dernière session",
	"Read again at every step. A plugin or MCP server you do not use here can be turned off for this project: <code>/plugin</code>, <code>/mcp</code>.":
		"Relu à chaque étape. Un plugin ou un serveur MCP inutile ici peut être désactivé pour ce projet : <code>/plugin</code>, <code>/mcp</code>.",
	"Latest sessions": "Dernières sessions",
	"The lighter a session, the less each step reads. <code>/compact</code> at a good stopping point, <code>/clear</code> for another subject, or the <code>autoCompactWindow</code> setting of Claude Code to compact earlier by itself.":
		"Plus une session est légère, moins chaque étape relit. <code>/compact</code> à un bon moment d'arrêt, <code>/clear</code> pour un autre sujet, ou le réglage <code>autoCompactWindow</code> de Claude Code pour compacter plus tôt tout seul.",
	"Heavy sessions": "Sessions trop lourdes",
	"Tells you, not the agent, when a session has become so large that compacting it would save a lot.":
		"Vous prévient, vous et pas l'agent, quand une session est devenue si grosse que la compacter ferait gagner beaucoup.",
	"Advise to compact from (tokens)":
		"Conseiller de compacter à partir de (tokens)",
	"Said once past this size, then once for each time this size again. 0: never.":
		"Dit une fois au-delà de cette taille, puis une fois à chaque fois cette taille en plus. 0 : jamais.",
	"At your next message to the agent.": "À votre prochain message à l'agent.",
	"Start of the session, and what is kept after a compaction":
		"Début de session, et ce qui est gardé après une compaction",
	"The agent's own answers and tool calls":
		"Les réponses de l'agent et ses appels d'outils",
	"Messages and reminders": "Messages et rappels",
	"Shell outputs": "Sorties du terminal",
	"Files read": "Fichiers lus",
	"Free-Context": "Free-Context",
	"Other tools": "Autres outils",
	"tokens read per step, on average": "tokens lus par étape, en moyenne",
	"tokens in the fullest session": "tokens dans la session la plus remplie",
	"of the whole context spared by Free-Context (estimate)":
		"de tout le contexte évité par Free-Context (estimation)",
	"Spared: what the shortened outputs would have added at each step, less Free-Context's own tools and searches. A session where it shortens little can cost more than it spares: the figure is then negative. The code graph and web pages are not counted.":
		"Évité : ce que les sorties raccourcies auraient ajouté à chaque étape, moins les outils et les recherches de Free-Context lui-même. Une session où il raccourcit peu peut coûter plus qu'il n'évite : le chiffre est alors négatif. Le graphe de code et les pages web ne sont pas comptés.",
	"tokens read in all, most of them from the cache":
		"tokens lus en tout, la plupart depuis le cache",
	"Claude Code, your instructions and the first messages":
		"Claude Code, vos consignes et les premiers messages",
	"Texts added by hooks": "Textes ajoutés par des hooks",
	"about {tokens} tokens": "environ {tokens} tokens",
	Steps: "Étapes",
	Compactions: "Compactions",
	"Tokens now": "Tokens maintenant",
	"At its fullest": "Au plus rempli",

	// When a setting takes effect (sent by the server)
	"Hooks: at the next agent action. MCP server: at its next start.":
		"Hooks : à la prochaine action de l'agent. Serveur MCP : à son prochain démarrage.",
	"At the next gateway start.": "Au prochain démarrage de la passerelle.",
	"At the next ctx_execute.": "Au prochain ctx_execute.",
	"At once, on the shared server.": "Tout de suite, sur le serveur partagé.",
	"At the next look for updates (every five minutes).":
		"À la prochaine recherche de mise à jour (toutes les cinq minutes).",
	"At once, on the shared team server (not on this machine's MCP server).":
		"Tout de suite, sur le serveur d'équipe (pas sur le serveur MCP de cette machine).",
	"At the next MCP server start. FREE_CONTEXT_* variables, if set, win.":
		"Au prochain démarrage du serveur MCP. Les variables FREE_CONTEXT_*, si elles existent, l'emportent.",
	// The terminal screen (free-context config)
	"Settings of the team server {server}.":
		"Réglages du serveur d'équipe {server}.",
	"The settings of this machine.": "Les réglages de cette machine.",
	"The language of this screen, on this machine.":
		"La langue de cet écran, sur cette machine.",
	"These are your own settings. Those of the Free-Context service of this machine: {command}":
		"Ce sont vos propres réglages. Ceux du service Free-Context de cette machine : {command}",
	"This file is not valid JSON. Saving here replaces it: {file}":
		"Ce fichier n'est pas du JSON valide. Enregistrer ici le remplace : {file}",
	"Up/Down: move   Enter: change   Left/Right: section   s: save   q: quit":
		"Haut/Bas : se déplacer   Entrée : modifier   Gauche/Droite : section   s : enregistrer   q : quitter",
	"Enter: confirm   Esc: cancel   Empty: the default":
		"Entrée : valider   Échap : annuler   Vide : valeur par défaut",
	"Arrows: choose   Enter: confirm   Esc: cancel":
		"Flèches : choisir   Entrée : valider   Échap : annuler",
	"Quit without saving?": "Quitter sans enregistrer ?",
	"Not saved: {names}.": "Non enregistré : {names}.",
	Quit: "Quitter",
	"Not a number: {text}": "Pas un nombre : {text}",
	"Give a name that is not taken.": "Donnez un nom qui n'est pas déjà pris.",
	default: "par défaut",
	Image: "Image",
};

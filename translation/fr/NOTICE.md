🇬🇧 [English version](../../NOTICE.md)

# NOTICE

Free-Context
Copyright 2026 Capitaine-steeve78 et les contributeurs de Free-Context.

Ce logiciel est distribué sous la licence Apache, version 2.0 (voir `LICENSE`).

## Police incluse

Le dashboard utilise la police JetBrains Mono, Copyright 2020 The JetBrains Mono Project Authors,
sous licence SIL Open Font License 1.1 (voir `assets/JetBrains-Mono-OFL.txt`).

## Grammaires d'analyse incluses

Le graphe de code utilise les grammaires tree-sitter TypeScript, TSX, Python, Go, Rust et Java
(`assets/grammars`), Copyright (c) 2014-2017 Max Brunsfeld (Go, Python, TypeScript et TSX), Maxim
Sokolov (Rust) et Ayman Nadeem (Java), sous licence MIT (voir les fichiers `*-LICENSE.txt` de
`assets/grammars`).

## Moteur de recherche sémantique

La recherche sémantique intégrée utilise ONNX Runtime Web (`onnxruntime-web`), Copyright (c)
Microsoft Corporation, sous licence MIT, et Tokenizers.js (`@huggingface/tokenizers`), sous
licence Apache-2.0. Les modèles téléchargés au premier usage ne font pas partie de ce dépôt : multilingual-e5-small
(intfloat, licence MIT) et all-MiniLM-L6-v2 (sentence-transformers, licence Apache-2.0), tous
deux dans la conversion ONNX de Xenova.

## Projet indépendant

Free-Context est un projet indépendant, écrit de zéro. Il n'est ni affilié, ni approuvé,
ni sponsorisé par les auteurs de « context-mode » ou de tout autre outil similaire.
Il n'en contient aucun code, aucun texte et aucun test (voir `CLEAN-ROOM.md`).
Les noms de produits cités appartiennent à leurs propriétaires respectifs.

## Aucune télémétrie

Free-Context n'envoie aucune donnée d'usage, aucune statistique et aucun rapport d'erreur à qui que
ce soit. Tout reste sur votre machine. Le réseau ne sert qu'à ce que vous demandez (une page web à
indexer, le gateway vers votre propre fournisseur de modèle, votre propre serveur d'équipe), à
télécharger le modèle de recherche une fois, et à lire et télécharger les nouvelles versions sur
GitHub.

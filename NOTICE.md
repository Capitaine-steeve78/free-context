🇫🇷 [Version française](translation/fr/NOTICE.md)

# NOTICE

Free-Context
Copyright 2026 Capitaine-steeve78 and the Free-Context contributors.

This software is distributed under the Apache License, version 2.0 (see `LICENSE`).

## Bundled font

The dashboard uses the JetBrains Mono font, Copyright 2020 The JetBrains Mono Project Authors,
under the SIL Open Font License 1.1 (see `assets/JetBrains-Mono-OFL.txt`).

## Bundled parser grammars

The code graph uses the tree-sitter TypeScript, TSX, Python, Go, Rust and Java grammars
(`assets/grammars`), Copyright (c) 2014-2017 Max Brunsfeld (Go, Python, TypeScript and TSX), Maxim
Sokolov (Rust) and Ayman Nadeem (Java), under the MIT license (see the `*-LICENSE.txt` files in
`assets/grammars`).

## Semantic search engine

The built-in semantic search runs ONNX Runtime Web (`onnxruntime-web`), Copyright (c) Microsoft
Corporation, under the MIT license, and Tokenizers.js (`@huggingface/tokenizers`), under the
Apache-2.0 license. The models it downloads on first use are not part of this repository: multilingual-e5-small
(intfloat, MIT license) and all-MiniLM-L6-v2 (sentence-transformers, Apache-2.0 license), both
in the ONNX conversion by Xenova.

## Independent project

Free-Context is an independent project, written from scratch. It is not affiliated with,
endorsed by, or sponsored by the authors of "context-mode" or any other similar tool.
It contains no code, no text and no test from them (see `CLEAN-ROOM.md`).
Product names mentioned belong to their respective owners.

## No telemetry

Free-Context does not send any usage data, statistics, or error reports to anyone. Everything stays
on your machine. The network is only used for what you ask (a web page to index, the gateway to your
own model provider, your own team server), to download the search model once, and to read and
download new versions on GitHub.

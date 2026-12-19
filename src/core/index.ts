// Couche « core » : la logique pure (sandbox, index FTS5, mémoire, règles Protect, statistiques).
// Règle d'architecture : ce dossier n'importe jamais rien depuis ../adapters ni ../providers
// (vérifié par test/architecture.test.ts). Il ne manipule que des objets internes.
export {};

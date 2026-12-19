/** Consommation de tokens d'une requête, dans un format commun à tous les fournisseurs. */
export interface Usage {
	model?: string;
	inputTokens: number;
	outputTokens: number;
	/** Tokens lus depuis le cache de prompt (moins chers). */
	cacheReadTokens: number;
	/** Tokens écrits dans le cache de prompt. */
	cacheWriteTokens: number;
}

/**
 * Tout ce que le gateway doit savoir d'une API de modèle. Le gateway lui-même ne connaît aucun format :
 * ajouter un fournisseur = écrire un codec.
 */
export interface ProviderCodec {
	id: string;
	/** Chemin HTTP servi par le gateway pour ce fournisseur (identique à celui de l'API d'origine), avec ses sous-chemins. */
	path: string;
	/** Adresse de l'API d'origine, modifiable par variable d'environnement. */
	defaultUpstream: string;
	/** Lit la consommation dans le corps complet d'une réponse (JSON ou flux SSE). */
	readUsage(body: string, contentType: string): Usage | undefined;
}

/** Découpe un flux Server-Sent Events et renvoie le JSON de chaque ligne « data: ». */
export function parseSseData(body: string): unknown[] {
	const events: unknown[] = [];
	for (const line of body.split(/\r?\n/)) {
		if (!line.startsWith("data:")) continue;
		const data = line.slice(5).trim();
		if (data === "" || data === "[DONE]") continue;
		try {
			events.push(JSON.parse(data));
		} catch {
			// ligne incomplète ou non JSON : ignorée, elle ne sert pas au comptage
		}
	}
	return events;
}

export interface ToolStats {
	calls: number;
	/** Octets produits par l'outil (sortie brute). */
	rawBytes: number;
	/** Octets réellement renvoyés dans le contexte de l'agent. */
	returnedBytes: number;
}

/** Compteurs d'économie de contexte pour la session en cours (en mémoire). */
export class Stats {
	readonly #byTool = new Map<string, ToolStats>();

	record(tool: string, rawBytes: number, returnedBytes: number): void {
		const s = this.#byTool.get(tool) ?? {
			calls: 0,
			rawBytes: 0,
			returnedBytes: 0,
		};
		s.calls++;
		s.rawBytes += rawBytes;
		s.returnedBytes += returnedBytes;
		this.#byTool.set(tool, s);
	}

	summary() {
		const tools = Object.fromEntries(this.#byTool);
		let raw = 0;
		let returned = 0;
		for (const s of this.#byTool.values()) {
			raw += s.rawBytes;
			returned += s.returnedBytes;
		}
		const savedPercent =
			raw === 0 ? 0 : Math.round((1 - returned / raw) * 1000) / 10;
		// shortcut: 4 caractères ≈ 1 token, remplacer par un vrai tokenizer si la précision compte (idée 10).
		return {
			rawBytes: raw,
			returnedBytes: returned,
			savedPercent,
			estimatedTokensSaved: Math.round((raw - returned) / 4),
			tools,
		};
	}
}

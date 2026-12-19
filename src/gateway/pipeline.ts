/** Une requête d'agent vers un modèle, telle que les middlewares la voient. */
export interface GatewayRequest {
	/** Fournisseur visé (id du codec : anthropic, openai…). */
	provider: string;
	headers: Record<string, string>;
	/** Corps JSON de la requête (messages, modèle, outils…). */
	body: Record<string, unknown>;
	/** Developer making the request, once the auth middleware has identified them (idea 9 quater). */
	user?: string;
}

/**
 * Un middleware reçoit la requête et renvoie la requête (éventuellement modifiée) à envoyer au modèle.
 * Pour refuser, il lève une GatewayRefusal. Exemples à venir : règles Protect, mémoire, quotas.
 */
export type Middleware = (
	request: GatewayRequest,
) => GatewayRequest | Promise<GatewayRequest>;

/** Refus volontaire d'un middleware : renvoyé tel quel à l'agent avec ce code HTTP. */
export class GatewayRefusal extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

/** Fait passer la requête dans chaque middleware, dans l'ordre. */
export async function runPipeline(
	request: GatewayRequest,
	middlewares: readonly Middleware[],
): Promise<GatewayRequest> {
	let current = request;
	for (const middleware of middlewares) current = await middleware(current);
	return current;
}

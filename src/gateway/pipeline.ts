/** One agent request to a model, as the middlewares see it. */
export interface GatewayRequest {
	/** Targeted provider (codec id: anthropic, openai...). */
	provider: string;
	headers: Record<string, string>;
	/** JSON body of the request (messages, model, tools...). */
	body: Record<string, unknown>;
	/** Developer making the request, once the auth middleware has identified them (idea 9 quater). */
	user?: string;
}

/**
 * A middleware receives the request and returns the request (possibly modified) to send to the model.
 * To refuse, it throws a GatewayRefusal. Upcoming examples: Protect rules, memory, quotas.
 */
export type Middleware = (
	request: GatewayRequest,
) => GatewayRequest | Promise<GatewayRequest>;

/** Deliberate refusal by a middleware: returned as-is to the agent with this HTTP status. */
export class GatewayRefusal extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

/** Passes the request through each middleware, in order. */
export async function runPipeline(
	request: GatewayRequest,
	middlewares: readonly Middleware[],
): Promise<GatewayRequest> {
	let current = request;
	for (const middleware of middlewares) current = await middleware(current);
	return current;
}

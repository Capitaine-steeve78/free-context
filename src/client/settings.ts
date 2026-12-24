// The team server's settings, read and changed by an admin from a light client.
import type { RemoteConfig } from "./config.js";

export class RefusedByServer extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

export const readServerSettings = (remote: RemoteConfig, name: string) =>
	request(remote, name, {});

export const saveServerSettings = (
	remote: RemoteConfig,
	name: string,
	value: unknown,
) =>
	request(remote, name, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(value),
	});

async function request(
	{ server, token }: RemoteConfig,
	name: string,
	init: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<unknown> {
	const response = await fetch(`${server}/api/config/${name}`, {
		...init,
		headers: { ...init.headers, authorization: `Bearer ${token}` },
		signal: AbortSignal.timeout(30_000),
	});
	const data = (await response.json().catch(() => ({}))) as { error?: string };
	if (!response.ok)
		throw new RefusedByServer(
			response.status,
			data.error ?? `The team server answered ${response.status}.`,
		);
	return data;
}

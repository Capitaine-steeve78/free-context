import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/server";
import { createServer } from "../src/server.js";

/** Connecte un client MCP en mémoire au serveur, pour les tests. */
export async function connect(server = createServer()) {
	const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
	await server.connect(serverSide);
	const client = new Client({ name: "test", version: "0" });
	await client.connect(clientSide);
	return client;
}

/** Appelle un outil et renvoie son texte. */
export async function call(
	client: Client,
	name: string,
	args: Record<string, unknown> = {},
) {
	const result = await client.callTool({ name, arguments: args });
	return {
		text: (result.content[0] as { text: string }).text,
		isError: result.isError === true,
	};
}

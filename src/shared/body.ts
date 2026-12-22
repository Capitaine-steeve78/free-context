/** The whole text of a request or response body; past `maxBytes`, stops with `tooLarge()`. */
export async function readLimited(
	body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
	maxBytes: number,
	tooLarge: () => Error,
): Promise<string> {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of body) {
		size += chunk.length;
		if (size > maxBytes) throw tooLarge();
		chunks.push(chunk);
	}
	return Buffer.concat(chunks).toString("utf8");
}

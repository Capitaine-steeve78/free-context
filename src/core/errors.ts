/** The message of whatever was thrown, for a person or an agent. */
export function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

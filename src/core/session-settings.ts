import { z } from "zod";

/** Settings file of the data folder: when to say that a session has become heavy. */
export const SESSION_FILE = "session.json";
export const sessionFileSchema = z.object({
	/** Tokens in the session from which the person is advised to compact it. 0: never. */
	alertTokens: z.number().int().nonnegative().default(120_000),
});

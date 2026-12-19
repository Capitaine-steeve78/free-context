// Secret detector: before saving text that will be read again later (memory, team sharing),
// make sure it does not contain a key or a token.

const SECRET_PATTERNS: { name: string; pattern: RegExp }[] = [
	{ name: "private key", pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
	{ name: "Anthropic key", pattern: /\bsk-ant-[\w-]{20,}/ },
	{ name: "OpenAI key", pattern: /\bsk-(proj-)?[A-Za-z0-9_-]{20,}/ },
	{ name: "AWS key", pattern: /\b(AKIA|ASIA)[A-Z0-9]{16}\b/ },
	{
		name: "GitHub token",
		pattern: /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,})/,
	},
	{ name: "Slack token", pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
	{ name: "Google key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
	{ name: "JWT", pattern: /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/ },
	{
		name: "plain-text password or key",
		// "password = ...", "api_key: ...", "token="..."" with a value of at least 8 characters
		pattern:
			/\b(pass(word|wd)?|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\s*[:=]\s*["']?[^\s"']{8,}/i,
	},
];

/** Name of the first kind of secret found in the text, or undefined. */
export function findSecret(text: string): string | undefined {
	return SECRET_PATTERNS.find(({ pattern }) => pattern.test(text))?.name;
}

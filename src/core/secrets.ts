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
		// With a capital, unlike the name of a C function.
		name: "Free-Context team token",
		pattern: /(?<![A-Za-z0-9])fc_(?=[\w-]{0,40}[A-Z])[\w-]{32,}/,
	},
	{ name: "Hugging Face token", pattern: /\bhf_[A-Za-z0-9]{30,}/ },
	{ name: "npm token", pattern: /\bnpm_[A-Za-z0-9]{36}\b/ },
	{ name: "GitLab token", pattern: /\bglpat-[\w-]{20,}/ },
	{
		name: "Stripe key",
		pattern: /\b((sk|rk)_(live|test)|whsec)_[A-Za-z0-9]{16,}/,
	},
	{
		// With a digit: "Bearer authentication-..." is only a text about it.
		name: "authorization token",
		pattern: /\bbearer\s+(?=[\w.~+/=-]*\d)[\w.~+/=-]{20,}/i,
	},
	{
		// postgres://user:password@host, except placeholders and postgres:postgres on a test machine.
		name: "password in an address",
		pattern:
			/\b[a-z][a-z0-9+.-]{1,20}:\/\/([^\s/:@]{0,100}):(?!\1@|(pass(word|wd)?|pwd|secret|x+|\*+|\.+|…|<[^>@]*>|\[[^\]@]*\]|\$\{?\w+\}?|\{+\w+\}+)@)[^\s/@]{1,200}@/i,
	},
	{
		// In French, with a digit or a sign: "mot de passe : obligatoire" is not one.
		name: "plain-text password or key",
		pattern:
			/\b(mot de passe|mdp)\s*[:=]\s*(?=\S{0,200}[\d!@#$%^&*])[^\s"']{8,}/i,
	},
	{
		name: "plain-text password or key",
		// "password = ...", "DB_PASSWORD=...", "api_key: ...", '"token": "..."', with a value of at
		// least 8 characters that is not read from elsewhere (a variable, a call, a placeholder).
		pattern:
			/(\bpass|(?<![A-Za-z0-9])(db|smtp|mail|user)_pass|(?<![A-Za-z0-9])(PG)?(password|passwd|pwd|secret|(api|access|secret|secret[_-]?access|private)[_-]?key|(api|access|auth|refresh)[_-]?token))["']?\s*[:=]\s*["']?(?!process\.env|os\.(environ|getenv)|\$\{|\$\w+(["'\s;:.,)]|->|$)|\{\{|<|\*{3}|[\w.]{1,100}\()[^\s"']{8,}/i,
	},
	{
		// DISCORD_TOKEN=..., in capitals as in a .env, with a long value that holds a digit.
		name: "plain-text password or key",
		pattern:
			/\b[A-Z][A-Z0-9_]{0,60}_(TOKEN|SECRET|KEY)\s*=\s*["']?(?=[^\s"']{0,200}\d)[\w.~+/=-]{20,}/,
	},
];

/**
 * The text without what does not show on the screen: a secret, or a text for an agent alone, could
 * hide there. Lines and tabs stay.
 */
export function withoutInvisible(text: string): string {
	return text.replace(/\p{C}|\p{Default_Ignorable_Code_Point}|\u2800/gu, (c) =>
		c === "\n" || c === "\r" || c === "\t" ? c : "",
	);
}

/** The text with every secret of a known shape replaced, for a log. */
export function maskSecrets(text: string): string {
	let masked = withoutInvisible(text).replace(
		// The whole key, not only its first line, even if the text stops before its end.
		/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g,
		"[masked: private key]",
	);
	for (const { name, pattern } of SECRET_PATTERNS)
		masked = masked.replace(
			new RegExp(pattern.source, `${pattern.flags}g`),
			`[masked: ${name}]`,
		);
	return masked;
}

/** Name of the first kind of secret found in the text, or undefined. It knows common shapes only. */
export function findSecret(text: string): string | undefined {
	const visible = withoutInvisible(text);
	return SECRET_PATTERNS.find(({ pattern }) => pattern.test(visible))?.name;
}

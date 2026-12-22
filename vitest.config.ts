import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
	// .claude/ may hold git worktrees of this repo (parallel agent sessions): never run their tests.
	test: {
		exclude: [...configDefaults.exclude, ".claude/**"],
		// The CI's Windows machines are at times four times slower than usual: 5 seconds is too short.
		testTimeout: 20_000,
	},
});

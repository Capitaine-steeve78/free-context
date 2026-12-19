import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
	// .claude/ may hold git worktrees of this repo (parallel agent sessions): never run their tests.
	test: { exclude: [...configDefaults.exclude, ".claude/**"] },
});

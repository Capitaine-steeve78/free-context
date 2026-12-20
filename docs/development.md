🇫🇷 [Version française](../translation/fr/docs/development.md)

# Development

Prerequisite: Node.js 24 or newer.

```sh
npm install
npm run check   # lint (Biome) + typecheck (tsc) + tests (Vitest)
npm run build   # compiles into dist/
npm run format  # fixes formatting
npm run bench   # reproducible benchmark (BENCHMARKS.md)
```

The GitHub Actions CI runs manually: Actions tab, CI workflow, "Run workflow".

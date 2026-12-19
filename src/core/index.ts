// "core" layer: pure logic (sandbox, FTS5 index, memory, Protect rules, statistics).
// Architecture rule: this folder never imports anything from ../adapters or ../providers
// (checked by test/architecture.test.ts). It only handles internal objects.
export {};

// "providers" layer: one module per model API, used only by the gateway.
import { anthropic } from "./anthropic.js";
import { openai } from "./openai.js";
import type { ProviderCodec } from "./types.js";

export type { ProviderCodec, Usage } from "./types.js";

export const providers: readonly ProviderCodec[] = [anthropic, openai];

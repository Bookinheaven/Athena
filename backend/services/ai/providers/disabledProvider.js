import { AI_ERROR_CODES, AiProviderError } from "../aiErrors.js";

/**
 * Default no-op provider used whenever AI is disabled.
 * Fails closed without making network, database, or filesystem calls.
 */
export function createDisabledProvider() {
  return Object.freeze({
    name: "disabled",
    enabled: false,
    model: null,
    async generateStructured() {
      throw new AiProviderError(
        AI_ERROR_CODES.AI_DISABLED,
        "AI provider is disabled.",
        { provider: "disabled" }
      );
    },
  });
}

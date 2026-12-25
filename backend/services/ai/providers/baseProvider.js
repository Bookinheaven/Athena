/**
 * Minimal provider-independent contract for Athena's AI layer.
 *
 * @typedef {Object} AiProviderResult
 * @property {string} provider
 * @property {string | null} model
 * @property {unknown} output
 * @property {{ inputTokens?: number, outputTokens?: number }} [usage]
 * @property {number} latencyMs
 *
 * @typedef {Object} AiProvider
 * @property {string} name
 * @property {boolean} enabled
 * @property {string | null} model
 * @property {(request: import("../aiSchemas.js").aiRequestSchema["_input"], options?: { schema?: import("zod").ZodType, signal?: AbortSignal }) => Promise<AiProviderResult>} generateStructured
 */

import { AI_ERROR_CODES, AiProviderError } from "../aiErrors.js";

/**
 * Verifies a provider instance satisfies the minimal AiProvider contract.
 *
 * @param {unknown} provider
 * @returns {AiProvider}
 */
export function validateProviderContract(provider) {
  if (
    !provider ||
    typeof provider !== "object" ||
    typeof provider.name !== "string" ||
    !provider.name.trim() ||
    typeof provider.enabled !== "boolean" ||
    typeof provider.generateStructured !== "function"
  ) {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_PROVIDER_UNSUPPORTED,
      "AI provider does not implement the required provider contract."
    );
  }
  return /** @type {AiProvider} */ (provider);
}

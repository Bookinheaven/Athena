import { AI_PROVIDER_TYPES } from "../../../config/aiConfig.js";
import { AI_ERROR_CODES, AiProviderError } from "../aiErrors.js";
import { validateProviderContract } from "./baseProvider.js";
import { createDisabledProvider } from "./disabledProvider.js";
import { createMockProvider } from "./mockProvider.js";
import { createOllamaProvider } from "./ollamaProvider.js";

/**
 * Selects and instantiates the backend AI provider from validated config.
 * Defaults to `disabled` when omitted. Rejects unsupported providers explicitly.
 *
 * @param {ReturnType<import("../../../config/aiConfig.js").parseAiConfig>} [aiConfig]
 * @param {{ mockOptions?: object, ollamaDeps?: { fetchImpl?: typeof fetch } }} [deps]
 */
export function createAiProvider(aiConfig = { provider: "disabled" }, deps = {}) {
  const providerName = aiConfig?.provider ?? "disabled";

  if (typeof providerName !== "string" || !AI_PROVIDER_TYPES.includes(providerName)) {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_PROVIDER_UNSUPPORTED,
      `Unsupported AI provider: ${String(providerName)}. Supported providers: ${AI_PROVIDER_TYPES.join(", ")}.`,
      { provider: typeof providerName === "string" ? providerName : "unknown" }
    );
  }

  switch (providerName) {
    case "disabled":
      return validateProviderContract(createDisabledProvider());
    case "mock":
      return validateProviderContract(createMockProvider(deps.mockOptions));
    case "ollama":
      return validateProviderContract(createOllamaProvider(aiConfig, deps.ollamaDeps));
    default:
      throw new AiProviderError(
        AI_ERROR_CODES.AI_PROVIDER_UNSUPPORTED,
        `Unsupported AI provider: ${providerName}.`,
        { provider: providerName }
      );
  }
}

export {
  validateProviderContract,
  createDisabledProvider,
  createMockProvider,
  createOllamaProvider,
};

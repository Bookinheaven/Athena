/**
 * Server-side AI privacy and consent boundary.
 *
 * Key invariants:
 * - Server-level provider availability (`aiConfig.enabled`) is NOT user consent.
 * - Consent is always resolved server-side and defaults strictly to DENIED.
 * - Any caller/renderer-supplied consent flag is ignored and never trusted.
 * - No database migration is introduced here; future persistence (e.g. users.ai_enabled)
 *   can be injected via `consentResolver` when user-facing AI ships.
 */

import { AI_ERROR_CODES, AiProviderError } from "./aiErrors.js";

/**
 * Default fail-closed consent resolver used when no server-side consent store is configured.
 * Always denies personal data sharing with AI providers.
 */
export async function defaultConsentResolver() {
  return Object.freeze({
    consented: false,
    source: "default_denied",
  });
}

/**
 * Verifies both independent gates before any personal application data may reach a model:
 * 1. Server provider is enabled (`aiConfig.provider !== "disabled"` and `aiConfig.enabled === true`).
 * 2. Server-side consent resolver explicitly returns `{ consented: true }` for the authenticated user.
 *
 * Renderer/client-supplied flags are intentionally never accepted or inspected.
 *
 * @param {{
 *   aiConfig?: { provider?: string, enabled?: boolean },
 *   userId?: string,
 *   consentResolver?: (args: { userId: string }) => Promise<{ consented?: boolean, source?: string }> | { consented?: boolean, source?: string }
 * }} params
 */
export async function assertAiAllowed({
  aiConfig,
  userId,
  consentResolver = defaultConsentResolver,
} = {}) {
  const provider =
    typeof aiConfig?.provider === "string" ? aiConfig.provider : "disabled";
  const serverEnabled = Boolean(aiConfig?.enabled) && provider !== "disabled";

  if (!serverEnabled) {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_DISABLED,
      "AI features are disabled on this server.",
      { provider: "disabled" }
    );
  }

  const cleanUserId = typeof userId === "string" ? userId.trim() : "";
  if (!cleanUserId) {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_CONSENT_REQUIRED,
      "Authenticated user identity is required to verify AI consent.",
      { provider }
    );
  }

  if (typeof consentResolver !== "function") {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_CONSENT_REQUIRED,
      "AI consent verification is unavailable.",
      { provider }
    );
  }

  let decision;
  try {
    decision = await consentResolver({ userId: cleanUserId });
  } catch (err) {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_CONSENT_REQUIRED,
      "Unable to verify AI consent.",
      { provider, cause: err }
    );
  }

  if (!decision || decision.consented !== true) {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_CONSENT_REQUIRED,
      "Explicit user consent is required before using AI features.",
      { provider }
    );
  }

  return Object.freeze({
    allowed: true,
    provider,
    consentSource:
      typeof decision.source === "string" && decision.source.trim()
        ? decision.source.trim()
        : "server_verified",
  });
}

/**
 * Creates a server-side consent resolver backed by the persisted `users.ai_enabled` column.
 * Fails closed (`consented: false`) whenever the user is missing or has not explicitly opted in.
 *
 * @param {{ userRepository: { findById: (id: string) => Promise<object|null> } }} deps
 */
export function createUserConsentResolver({ userRepository } = {}) {
  if (!userRepository || typeof userRepository.findById !== "function") {
    throw new Error("createUserConsentResolver requires a userRepository with findById().");
  }

  return async function resolvePersistedUserConsent({ userId } = {}) {
    const cleanId = typeof userId === "string" ? userId.trim() : "";
    if (!cleanId) {
      return Object.freeze({ consented: false, source: "missing_user" });
    }

    const user = await userRepository.findById(cleanId);
    if (!user) {
      return Object.freeze({ consented: false, source: "user_not_found" });
    }

    const enabled = user.settings?.ai?.enabled === true;
    return Object.freeze({
      consented: enabled,
      source: enabled ? "user_settings" : "user_settings_denied",
    });
  };
}

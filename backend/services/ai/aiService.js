/**
 * Backend-only AI orchestration service integrating M1-A providers with M1-B1 safeguards:
 * 1. Server disabled-by-default check (`aiConfig`).
 * 2. Server-side explicit consent check (`aiPrivacy.js`) — ignores any client consent flag.
 * 3. Trusted prompt & allowlisted context construction (`promptBuilder.js`).
 * 4. Pre-abort check before reserving concurrency capacity.
 * 5. Per-user distributed concurrency lease (`createConcurrencyGuard`).
 * 6. Provider call with `AbortSignal` passthrough and strict Zod output validation.
 * 7. Atomic token-safe lease cleanup in `finally`.
 * 8. Privacy-safe allowlisted telemetry (`aiTelemetry.js`).
 *
 * No HTTP routes, no DB writes, no RAG/agents/memory/write-capable tools.
 */

import { AI_PROVIDER_TYPES } from "../../config/aiConfig.js";
import { RedisUnavailableError } from "../../infrastructure/redis/redisClient.js";
import { AI_ERROR_CODES, AiProviderError, isAiProviderError } from "./aiErrors.js";
import { assertAiAllowed, defaultConsentResolver } from "./aiPrivacy.js";
import { defaultTelemetrySink, emitAiTelemetry } from "./aiTelemetry.js";
import { buildBoundedPrompt } from "./promptBuilder.js";
import { createAiProvider } from "./providers/index.js";

function mapErrorToOutcome(err) {
  if (!isAiProviderError(err)) return "error";
  switch (err.code) {
    case AI_ERROR_CODES.AI_DISABLED:
      return "disabled";
    case AI_ERROR_CODES.AI_CONSENT_REQUIRED:
      return "consent_denied";
    case AI_ERROR_CODES.AI_RATE_LIMITED:
      return "rate_limited";
    case AI_ERROR_CODES.AI_REQUEST_ABORTED:
      return "aborted";
    case AI_ERROR_CODES.AI_PROVIDER_TIMEOUT:
      return "timeout";
    case AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE:
      return "unavailable";
    case AI_ERROR_CODES.AI_MALFORMED_OUTPUT:
      return "malformed_output";
    case AI_ERROR_CODES.AI_INVALID_REQUEST:
      return "invalid_request";
    default:
      return "error";
  }
}

/**
 * Creates a backend-only AI orchestration service.
 *
 * @param {{
 *   aiConfig?: { provider: string, enabled: boolean, timeoutMs?: number, maxOutputTokens?: number, temperature?: number, ollama?: object },
 *   provider?: import("./providers/baseProvider.js").AiProvider,
 *   consentResolver?: Function,
 *   concurrencyGuard?: { acquire: (identifier: string, overrideLeaseMs?: number) => Promise<any>, maxConcurrent?: number, leaseMs?: number },
 *   telemetrySink?: (event: object) => void | Promise<void>,
 *   nowFn?: () => number
 * }} [deps]
 */
export function createAiService(deps = {}) {
  const aiConfig = deps.aiConfig || Object.freeze({ provider: "disabled", enabled: false });
  const provider = deps.provider || createAiProvider(aiConfig);
  const consentResolver = deps.consentResolver || defaultConsentResolver;
  const concurrencyGuard = deps.concurrencyGuard || null;
  const telemetrySink = deps.telemetrySink || defaultTelemetrySink;
  const nowFn = typeof deps.nowFn === "function" ? deps.nowFn : Date.now;

  const safeProviderName = AI_PROVIDER_TYPES.includes(provider?.name)
    ? provider.name
    : "disabled";

  /**
   * Executes a single read-only structured AI request through all M1-B1 safeguards.
   *
   * Note: Any client-supplied consent flag (e.g. `input.consent`, `input.aiEnabled`) is
   * intentionally ignored. Consent is always resolved server-side via `consentResolver`.
   *
   * @param {{
   *   userId: string,
   *   templateKey?: string,
   *   userPrompt: string,
   *   context?: Record<string, unknown>,
   *   contextAllowlist?: string[] | Set<string> | Record<string, unknown>,
   *   contextLimits?: object,
   *   feature?: string,
   *   requestId?: string,
   *   options?: { maxOutputTokens?: number, temperature?: number, timeoutMs?: number },
   *   schema?: import("zod").ZodType,
   *   signal?: AbortSignal
   * }} input
   */
  async function executeStructured(input = {}) {
    const startedAt = nowFn();
    const operation = input.feature || input.templateKey || "assistant_summary";
    const requestId =
      typeof input.requestId === "string" && /^[a-zA-Z0-9._-]{1,64}$/.test(input.requestId)
        ? input.requestId
        : undefined;

    let promptVersion;
    let contextBytes;
    let contextTruncated;
    let lease = null;

    const record = (outcome, extra = {}) => {
      emitAiTelemetry(
        {
          ...(requestId ? { requestId } : {}),
          operation,
          provider: safeProviderName,
          model: provider?.model ?? null,
          ...(promptVersion ? { promptVersion } : {}),
          outcome,
          latencyMs: Math.max(0, Math.round(nowFn() - startedAt)),
          ...(contextBytes !== undefined ? { contextBytes } : {}),
          ...(contextTruncated !== undefined ? { contextTruncated } : {}),
          ...extra,
        },
        telemetrySink
      );
    };

    try {
      // Gate 1 (server enabled) + Gate 2 (explicit server-side consent; ignores client flags)
      await assertAiAllowed({
        aiConfig,
        userId: input.userId,
        consentResolver,
      });

      // Gate 3: Build trusted prompt & strictly allowlisted context
      const built = buildBoundedPrompt({
        templateKey: input.templateKey,
        userPrompt: input.userPrompt,
        context: input.context,
        contextAllowlist: input.contextAllowlist,
        contextLimits: input.contextLimits,
        feature: input.feature,
        options: input.options,
        // Explicitly forward forbidden keys if someone passed them so promptBuilder rejects them
        ...(input.messages !== undefined ? { messages: input.messages } : {}),
        ...(input.systemPrompt !== undefined ? { systemPrompt: input.systemPrompt } : {}),
        ...(input.systemInstruction !== undefined
          ? { systemInstruction: input.systemInstruction }
          : {}),
        ...(input.tools !== undefined ? { tools: input.tools } : {}),
      });

      promptVersion = built.meta.promptVersion;
      contextBytes = built.meta.contextBytes;
      contextTruncated = built.meta.contextTruncated;

      // Pre-abort check before acquiring concurrency lease
      if (input.signal?.aborted) {
        throw new AiProviderError(
          AI_ERROR_CODES.AI_REQUEST_ABORTED,
          "AI request was cancelled by caller.",
          { provider: safeProviderName }
        );
      }

      // Gate 4: Acquire distributed per-user concurrency lease (fail-closed on Redis outage)
      if (concurrencyGuard) {
        try {
          lease = await concurrencyGuard.acquire(`user:${String(input.userId).trim()}`);
        } catch (err) {
          if (err instanceof RedisUnavailableError || err?.code === "REDIS_UNAVAILABLE") {
            throw new AiProviderError(
              AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
              "AI concurrency service is temporarily unavailable.",
              { provider: safeProviderName, statusCode: 503, retryable: true, cause: err }
            );
          }
          throw err;
        }

        if (!lease?.acquired) {
          throw new AiProviderError(
            AI_ERROR_CODES.AI_RATE_LIMITED,
            "Too many concurrent AI requests. Please wait for an active request to finish.",
            { provider: safeProviderName, statusCode: 429, retryable: true }
          );
        }
      }

      // Gate 5: Invoke M1-A provider (strictly validates structured output + AbortSignal)
      const result = await provider.generateStructured(built.request, {
        schema: input.schema,
        signal: input.signal,
      });

      record("ok", {
        model: result.model ?? provider?.model ?? null,
        ...(result.usage?.inputTokens !== undefined
          ? { inputTokens: result.usage.inputTokens }
          : {}),
        ...(result.usage?.outputTokens !== undefined
          ? { outputTokens: result.usage.outputTokens }
          : {}),
      });

      return result;
    } catch (err) {
      const normalizedError = isAiProviderError(err)
        ? err
        : new AiProviderError(
            AI_ERROR_CODES.AI_PROVIDER_ERROR,
            "AI operation failed.",
            { provider: safeProviderName, cause: err }
          );

      record(mapErrorToOutcome(normalizedError), {
        errorCode: normalizedError.code,
      });

      throw normalizedError;
    } finally {
      if (lease && lease.acquired) {
        await lease.release();
      }
    }
  }

  return Object.freeze({
    executeStructured,
  });
}

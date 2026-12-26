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
import { AI_SCHEMA_LIMITS, askAthenaModelOutputSchema } from "./aiSchemas.js";
import { assertAiAllowed, defaultConsentResolver } from "./aiPrivacy.js";
import { defaultTelemetrySink, emitAiTelemetry } from "./aiTelemetry.js";
import {
  buildDeterministicActivitySummary,
  buildEvidenceCatalog,
  resolveGroundedFacts,
  resolveGroundedRecommendations,
} from "./evidenceGrounding.js";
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
 * When `aiConfig` enables a provider (`enabled: true` and `provider !== "disabled"`),
 * both `rateLimiter` (with `.consume(identifier)`) and `concurrencyGuard` (with `.acquire(identifier)`)
 * are MANDATORY so callers cannot silently bypass sliding-window or concurrency protection.
 * When AI is disabled, construction succeeds with zero Redis dependency.
 *
 * @param {{
 *   aiConfig?: { provider: string, enabled: boolean, timeoutMs?: number, maxOutputTokens?: number, temperature?: number, ollama?: object },
 *   provider?: import("./providers/baseProvider.js").AiProvider,
 *   consentResolver?: Function,
 *   contextAssembler?: { assembleAskAthenaContext: (args: { userId: string, now?: Date, focusRangeDays?: number }) => Promise<{ context: object, allowlist: object, limits: object, meta: object }> },
 *   rateLimiter?: { consume: (identifier: string) => Promise<{ success: boolean, limit: number, remaining: number, reset: number, retryAfterSec?: number }> },
 *   concurrencyGuard?: { acquire: (identifier: string, overrideLeaseMs?: number) => Promise<any>, maxConcurrent?: number, leaseMs?: number },
 *   telemetrySink?: (event: object) => void | Promise<void>,
 *   nowFn?: () => number
 * }} [deps]
 */
export function createAiService(deps = {}) {
  const aiConfig = deps.aiConfig || Object.freeze({ provider: "disabled", enabled: false });
  const provider = deps.provider || createAiProvider(aiConfig);
  const consentResolver = deps.consentResolver || defaultConsentResolver;
  const contextAssembler = deps.contextAssembler || null;
  const rateLimiter = deps.rateLimiter || null;
  const concurrencyGuard = deps.concurrencyGuard || null;
  const telemetrySink = deps.telemetrySink || defaultTelemetrySink;
  const nowFn = typeof deps.nowFn === "function" ? deps.nowFn : Date.now;

  const isServerEnabled =
    Boolean(aiConfig?.enabled) && aiConfig?.provider !== "disabled";

  if (isServerEnabled) {
    if (!rateLimiter || typeof rateLimiter.consume !== "function") {
      throw new Error(
        "Enabled AI service requires a rateLimiter implementing consume(identifier)."
      );
    }
    if (!concurrencyGuard || typeof concurrencyGuard.acquire !== "function") {
      throw new Error(
        "Enabled AI service requires a concurrencyGuard implementing acquire(identifier)."
      );
    }
  }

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

      // Gate 3: Validate prompt (never runs DB context queries on invalid input)
      const forbiddenForward = {
        ...(input.messages !== undefined ? { messages: input.messages } : {}),
        ...(input.systemPrompt !== undefined ? { systemPrompt: input.systemPrompt } : {}),
        ...(input.systemInstruction !== undefined
          ? { systemInstruction: input.systemInstruction }
          : {}),
        ...(input.tools !== undefined ? { tools: input.tools } : {}),
      };

      if (contextAssembler && input.context !== undefined) {
        throw new AiProviderError(
          AI_ERROR_CODES.AI_INVALID_REQUEST,
          "Client-supplied context is not accepted when server-side context assembly is enabled.",
          { provider: safeProviderName }
        );
      }

      let built = buildBoundedPrompt({
        templateKey: input.templateKey,
        userPrompt: input.userPrompt,
        ...(contextAssembler
          ? {}
          : {
              context: input.context,
              contextAllowlist: input.contextAllowlist,
              contextLimits: input.contextLimits,
            }),
        feature: input.feature,
        options: input.options,
        ...forbiddenForward,
      });

      promptVersion = built.meta.promptVersion;
      contextBytes = built.meta.contextBytes;
      contextTruncated = built.meta.contextTruncated;

      // Pre-abort check before consuming rate-limit quota or acquiring concurrency lease
      if (input.signal?.aborted) {
        throw new AiProviderError(
          AI_ERROR_CODES.AI_REQUEST_ABORTED,
          "AI request was cancelled by caller.",
          { provider: safeProviderName }
        );
      }

      const userKey = `user:${String(input.userId).trim()}`;
      let rateLimitMeta = null;

      // Gate 4: Service-level distributed sliding-window rate limit (fail-closed on Redis outage)
      // Enforced strictly BEFORE expensive DB context assembly queries.
      if (rateLimiter) {
        let limitResult;
        try {
          limitResult = await rateLimiter.consume(userKey);
        } catch (err) {
          throw new AiProviderError(
            AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
            "AI rate-limit service is temporarily unavailable.",
            { provider: safeProviderName, statusCode: 503, retryable: true, cause: err }
          );
        }

        rateLimitMeta = {
          limit: limitResult.limit,
          remaining: Math.max(0, limitResult.remaining),
          reset: limitResult.reset,
          retryAfterSec: limitResult.retryAfterSec ?? 0,
        };

        if (!limitResult.success) {
          const limitErr = new AiProviderError(
            AI_ERROR_CODES.AI_RATE_LIMITED,
            "Too many AI requests. Please wait a few minutes and try again.",
            { provider: safeProviderName, statusCode: 429, retryable: true }
          );
          limitErr.rateLimit = rateLimitMeta;
          throw limitErr;
        }
      }

      // Gate 5: Acquire distributed per-user concurrency lease (fail-closed on Redis outage)
      if (concurrencyGuard) {
        try {
          lease = await concurrencyGuard.acquire(userKey);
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
          const concErr = new AiProviderError(
            AI_ERROR_CODES.AI_RATE_LIMITED,
            "Too many concurrent AI requests. Please wait for an active request to finish.",
            { provider: safeProviderName, statusCode: 429, retryable: true }
          );
          if (rateLimitMeta) {
            concErr.rateLimit = rateLimitMeta;
          }
          throw concErr;
        }
      }

      // Gate 5b: Server-side authenticated context assembly (runs only after auth/consent/limit/lease)
      let contextFactsMeta = null;
      let evidenceCatalog = null;
      let activitySummary = null;
      const isAskAthenaGrounded =
        Boolean(contextAssembler) && input.templateKey === "ask_athena";

      if (contextAssembler) {
        const assembled = await contextAssembler.assembleAskAthenaContext({
          userId: String(input.userId).trim(),
          focusRangeDays: input.focusRangeDays,
        });
        if (isAskAthenaGrounded) {
          evidenceCatalog = buildEvidenceCatalog(assembled.context, assembled.meta);
          activitySummary = buildDeterministicActivitySummary(
            assembled.context,
            assembled.meta
          );
        }
        built = buildBoundedPrompt({
          templateKey: input.templateKey,
          userPrompt: input.userPrompt,
          context: assembled.context,
          contextAllowlist: assembled.allowlist,
          contextLimits: assembled.limits,
          ...(evidenceCatalog ? { availableFactIds: evidenceCatalog.availableIds } : {}),
          feature: input.feature,
          options: input.options,
          ...forbiddenForward,
        });
        promptVersion = built.meta.promptVersion;
        contextBytes = built.meta.contextBytes;
        contextTruncated = built.meta.contextTruncated;
        contextFactsMeta = assembled.meta;
      }

      // Check again if caller cancelled while assembling context
      if (input.signal?.aborted) {
        throw new AiProviderError(
          AI_ERROR_CODES.AI_REQUEST_ABORTED,
          "AI request was cancelled by caller.",
          { provider: safeProviderName }
        );
      }

      // Gate 6: Invoke M1-A provider (strictly validates structured output + AbortSignal)
      const effectiveSchema =
        input.schema || (isAskAthenaGrounded ? askAthenaModelOutputSchema : undefined);
      const result = await provider.generateStructured(built.request, {
        schema: effectiveSchema,
        signal: input.signal,
      });

      // Gate 7: Resolve factual evidence & recommendation task refs strictly from backend catalog
      let grounding = null;
      if (evidenceCatalog) {
        const factResolution = resolveGroundedFacts(result.output?.factRefs, evidenceCatalog, {
          maxFacts: AI_SCHEMA_LIMITS.maxFacts,
          contextMeta: contextFactsMeta,
        });
        const recResolution = resolveGroundedRecommendations(
          result.output?.suggestions,
          evidenceCatalog
        );
        grounding = {
          activitySummary,
          facts: factResolution.facts,
          groundedFacts: factResolution.groundedFacts,
          recommendations: recResolution.recommendations,
          backendWarnings: [
            ...new Set([
              ...factResolution.backendWarnings,
              ...recResolution.backendWarnings,
            ]),
          ],
          meta: {
            ...factResolution.meta,
            activitySummaryOrigin: "backend_deterministic",
            ...recResolution.meta,
          },
        };
      }

      record("ok", {
        model: result.model ?? provider?.model ?? null,
        ...(result.usage?.inputTokens !== undefined
          ? { inputTokens: result.usage.inputTokens }
          : {}),
        ...(result.usage?.outputTokens !== undefined
          ? { outputTokens: result.usage.outputTokens }
          : {}),
        ...(result.doneReason !== undefined ? { doneReason: result.doneReason } : {}),
      });

      return {
        ...result,
        ...(rateLimitMeta ? { rateLimit: rateLimitMeta } : {}),
        ...(contextFactsMeta ? { contextMeta: contextFactsMeta } : {}),
        ...(grounding ? { grounding } : {}),
      };
    } catch (err) {
      const normalizedError = isAiProviderError(err)
        ? err
        : new AiProviderError(
            AI_ERROR_CODES.AI_PROVIDER_ERROR,
            "AI operation failed.",
            { provider: safeProviderName, cause: err }
          );

      const diag =
        normalizedError.diagnostics && typeof normalizedError.diagnostics === "object"
          ? normalizedError.diagnostics
          : {};
      record(mapErrorToOutcome(normalizedError), {
        errorCode: normalizedError.code,
        ...(diag.inputTokens !== undefined ? { inputTokens: diag.inputTokens } : {}),
        ...(diag.outputTokens !== undefined ? { outputTokens: diag.outputTokens } : {}),
        ...(diag.doneReason !== undefined ? { doneReason: diag.doneReason } : {}),
        ...(diag.failureReason !== undefined ? { failureReason: diag.failureReason } : {}),
        ...(Array.isArray(diag.validationIssues) && diag.validationIssues.length > 0
          ? { validationIssues: diag.validationIssues }
          : {}),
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

import crypto from "crypto";
import { z } from "zod";
import { getSafeAiStatus } from "../config/aiConfig.js";
import { AI_ERROR_CODES, isAiProviderError } from "../services/ai/aiErrors.js";
import { AI_SCHEMA_LIMITS } from "../services/ai/aiSchemas.js";

export const MAX_QUESTION_LENGTH = 2000;

export const askAthenaRequestSchema = z
  .object({
    question: z
      .string({ error: "question must be a string." })
      .trim()
      .min(1, "question must not be empty.")
      .max(
        MAX_QUESTION_LENGTH,
        `question must not exceed ${MAX_QUESTION_LENGTH} characters.`
      ),
  })
  .strict();

function applyRateLimitHeaders(res, rateLimit) {
  if (!rateLimit || typeof rateLimit !== "object") return;
  if (Number.isFinite(rateLimit.limit)) {
    res.setHeader("RateLimit-Limit", String(rateLimit.limit));
  }
  if (Number.isFinite(rateLimit.remaining)) {
    res.setHeader("RateLimit-Remaining", String(Math.max(0, rateLimit.remaining)));
  }
  if (Number.isFinite(rateLimit.reset)) {
    res.setHeader("RateLimit-Reset", String(Math.ceil(rateLimit.reset / 1000)));
  }
  if (Number.isFinite(rateLimit.retryAfterSec) && rateLimit.retryAfterSec > 0) {
    res.setHeader("Retry-After", String(Math.max(1, Math.ceil(rateLimit.retryAfterSec))));
  }
}

function canWriteResponse(res) {
  return Boolean(res && !res.writableEnded && !res.destroyed && !res.headersSent);
}

/**
 * Creates the Express controller for Ask Athena (`POST /api/ai/ask`).
 *
 * Security invariants:
 * - Accepts strictly `{ question }` (rejects unknown fields such as `userId`,
 *   `context`, `consent`, `systemPrompt`, `messages`, `tools`, or `provider`).
 * - Obtains `userId` exclusively from `req.user.id` (verified by sessionAuth).
 * - Propagates client disconnect via `AbortController` and cleans up listeners in `finally`.
 * - Never writes a second response after disconnect and never leaks internal error details.
 *
 * @param {{
 *   aiService: { executeStructured: Function },
 *   aiConfig?: { provider?: string, enabled?: boolean },
 *   userRepository?: { findById: (id: string) => Promise<object|null> }
 * }} deps
 */
export function createAiController({ aiService, aiConfig = null, userRepository = null } = {}) {
  if (!aiService || typeof aiService.executeStructured !== "function") {
    throw new Error("createAiController requires an aiService with executeStructured().");
  }

  /**
   * Read-only availability check separating server provider availability
   * from the authenticated user's persisted consent.
   * Never exposes internal provider names, base URLs, models, or credentials.
   */
  async function status(req, res) {
    const userId = req.user?.id;
    if (!userId || typeof userId !== "string") {
      return res.status(401).json({
        success: false,
        code: "UNAUTHORIZED",
        message: "Authentication required.",
        retryable: false,
      });
    }

    const safeStatus = getSafeAiStatus(aiConfig || {});
    let consentEnabled = Boolean(req.user?.settings?.ai?.enabled);

    if (userRepository && typeof userRepository.findById === "function") {
      try {
        const userRecord = await userRepository.findById(userId);
        consentEnabled = Boolean(userRecord?.settings?.ai?.enabled);
      } catch {
        return res.status(503).json({
          success: false,
          code: AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
          message: "Unable to verify AI preferences right now.",
          retryable: true,
        });
      }
    }

    const providerEnabled = Boolean(safeStatus.enabled);
    return res.status(200).json({
      success: true,
      status: {
        providerEnabled,
        consentEnabled,
        available: providerEnabled && consentEnabled,
      },
    });
  }

  async function ask(req, res) {
    const parsedBody = askAthenaRequestSchema.safeParse(req.body);
    if (!parsedBody.success) {
      const firstIssue = parsedBody.error.issues[0];
      const message =
        firstIssue?.code === "unrecognized_keys"
          ? "Request contains unsupported fields."
          : firstIssue?.message || "Invalid request payload.";
      return res.status(400).json({
        success: false,
        code: AI_ERROR_CODES.AI_INVALID_REQUEST,
        message,
        retryable: false,
      });
    }

    const userId = req.user?.id;
    if (!userId || typeof userId !== "string") {
      return res.status(401).json({
        success: false,
        code: "UNAUTHORIZED",
        message: "Authentication required.",
        retryable: false,
      });
    }

    const requestId = `ask_${crypto.randomUUID().slice(0, 12)}`;
    const abortController = new AbortController();
    const onClientDisconnect = () => {
      if (!res.writableEnded) {
        abortController.abort(new Error("Client disconnected"));
      }
    };

    // Note: listen on `req` "aborted" and `res` "close" (NOT `req` "close",
    // which fires normally once the request body stream finishes reading).
    req.on("aborted", onClientDisconnect);
    res.on("close", onClientDisconnect);

    try {
      const result = await aiService.executeStructured({
        userId,
        templateKey: "ask_athena",
        feature: "ask_athena",
        userPrompt: parsedBody.data.question,
        requestId,
        signal: abortController.signal,
      });

      if (!canWriteResponse(res) || abortController.signal.aborted) {
        return undefined;
      }

      applyRateLimitHeaders(res, result.rateLimit);

      const grounding = result.grounding || null;
      const backendFacts = Array.isArray(grounding?.facts) ? grounding.facts : [];
      const groundedFacts = Array.isArray(grounding?.groundedFacts)
        ? grounding.groundedFacts
        : [];
      const backendWarnings = Array.isArray(grounding?.backendWarnings)
        ? grounding.backendWarnings
        : [];
      const modelWarnings = Array.isArray(result.output.warnings)
        ? result.output.warnings
        : [];
      const mergedWarnings = [...new Set([...backendWarnings, ...modelWarnings])].slice(
        0,
        AI_SCHEMA_LIMITS.maxWarnings
      );

      return res.status(200).json({
        success: true,
        answer: {
          activitySummary: grounding?.activitySummary || null,
          summary: result.output.summary,
          facts: backendFacts,
          groundedFacts,
          suggestions: Array.isArray(grounding?.recommendations)
            ? grounding.recommendations
            : Array.isArray(result.output.suggestions)
              ? result.output.suggestions
              : [],
          ...(result.output.confidence ? { confidence: result.output.confidence } : {}),
          warnings: mergedWarnings,
        },
        meta: {
          source: result.contextMeta?.source || "athena_authenticated_context",
          timezone: result.contextMeta?.timezone || "UTC",
          productDate: result.contextMeta?.productDate || null,
          asOf: result.contextMeta?.asOf || new Date().toISOString(),
          focusWindow: result.contextMeta?.focusWindow || null,
          truncated: Boolean(
            result.contextMeta?.anyToolTruncated || grounding?.meta?.truncated
          ),
          grounding: grounding?.meta || {
            factsOrigin: "backend_context",
            activitySummaryOrigin: "backend_deterministic",
            modelSummaryVerified: false,
            requestedRefCount: 0,
            resolvedRefCount: 0,
            ignoredRefCount: 0,
            unavailableRefCount: 0,
            requestedTaskRefCount: 0,
            resolvedTaskRefCount: 0,
            ignoredTaskRefCount: 0,
            truncated: Boolean(result.contextMeta?.anyToolTruncated),
            truncatedSections: [],
          },
        },
      });
    } catch (err) {
      if (abortController.signal.aborted || !canWriteResponse(res)) {
        return undefined;
      }

      if (isAiProviderError(err)) {
        applyRateLimitHeaders(res, err.rateLimit);
        if (err.code === AI_ERROR_CODES.AI_MALFORMED_OUTPUT) {
          const d = err.diagnostics && typeof err.diagnostics === "object" ? err.diagnostics : {};
          console.warn("[AiController.ask] Malformed AI output rejected", {
            requestId,
            status: err.statusCode || 502,
            code: err.code,
            failureReason: d.failureReason || null,
            doneReason: d.doneReason || null,
            inputTokens: d.inputTokens ?? null,
            outputTokens: d.outputTokens ?? null,
            validationIssues: Array.isArray(d.validationIssues) ? d.validationIssues : [],
          });
        }
        return res.status(err.statusCode || 502).json({
          success: false,
          code: err.code,
          message: err.message,
          retryable: Boolean(err.retryable),
        });
      }

      console.error("[AiController.ask] Unexpected error:", err?.name || "Error");
      return res.status(500).json({
        success: false,
        code: AI_ERROR_CODES.AI_PROVIDER_ERROR,
        message: "Unable to process your question right now.",
        retryable: false,
      });
    } finally {
      req.removeListener("aborted", onClientDisconnect);
      res.removeListener("close", onClientDisconnect);
    }
  }

  return Object.freeze({ ask, status });
}

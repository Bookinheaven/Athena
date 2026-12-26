/**
 * Privacy-safe AI operational telemetry.
 *
 * Strictly allowlisted non-PII metadata only:
 * - Never emits prompts, completions, context payloads, credentials, cookies, tokens,
 *   IP addresses, emails, usernames, or raw user IDs.
 * - Sink failures are swallowed so telemetry never breaks request execution.
 */

import { z } from "zod";
import { AI_PROVIDER_TYPES } from "../../config/aiConfig.js";
import { AI_ERROR_CODES } from "./aiErrors.js";

export const AI_TELEMETRY_OUTCOMES = Object.freeze([
  "ok",
  "disabled",
  "consent_denied",
  "rate_limited",
  "aborted",
  "timeout",
  "unavailable",
  "malformed_output",
  "invalid_request",
  "error",
]);

const ERROR_CODE_VALUES = Object.freeze(Object.values(AI_ERROR_CODES));

export const aiTelemetryEventSchema = z
  .object({
    requestId: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9._-]+$/)
      .optional(),
    operation: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9._-]+$/),
    provider: z.enum(AI_PROVIDER_TYPES),
    model: z.string().trim().min(1).max(128).nullable(),
    promptVersion: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .regex(/^[a-zA-Z0-9._-]+$/)
      .optional(),
    outcome: z.enum(AI_TELEMETRY_OUTCOMES),
    errorCode: z.enum(ERROR_CODE_VALUES).optional(),
    latencyMs: z.number().int().nonnegative().max(600000),
    inputTokens: z.number().int().nonnegative().optional(),
    outputTokens: z.number().int().nonnegative().optional(),
    doneReason: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .regex(/^[a-zA-Z0-9._-]+$/)
      .optional(),
    failureReason: z
      .enum(["empty_output", "invalid_json", "non_object", "schema_mismatch"])
      .optional(),
    validationIssues: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(64)
          .regex(/^[a-zA-Z0-9._$:-]+$/)
      )
      .max(5)
      .optional(),
    contextBytes: z.number().int().nonnegative().max(1048576).optional(),
    contextTruncated: z.boolean().optional(),
    timestamp: z.string().datetime(),
  })
  .strict();

const ALLOWED_KEYS = Object.freeze([
  "requestId",
  "operation",
  "provider",
  "model",
  "promptVersion",
  "outcome",
  "errorCode",
  "latencyMs",
  "inputTokens",
  "outputTokens",
  "doneReason",
  "failureReason",
  "validationIssues",
  "contextBytes",
  "contextTruncated",
  "timestamp",
]);

/**
 * Projects any raw candidate object strictly onto allowlisted telemetry fields
 * and validates the result with Zod. Drops prompts, completions, context, secrets,
 * and identifiers even if accidentally passed in.
 *
 * @param {Record<string, unknown>} rawEvent
 */
export function sanitizeTelemetryEvent(rawEvent) {
  if (!rawEvent || typeof rawEvent !== "object" || Array.isArray(rawEvent)) {
    return null;
  }

  const picked = {};
  for (const key of ALLOWED_KEYS) {
    if (rawEvent[key] !== undefined) {
      picked[key] = rawEvent[key];
    }
  }

  if (picked.timestamp === undefined) {
    picked.timestamp = new Date().toISOString();
  }
  if (picked.provider && !AI_PROVIDER_TYPES.includes(picked.provider)) {
    picked.provider = "disabled";
  }
  if (picked.model === undefined) {
    picked.model = null;
  }

  const parsed = aiTelemetryEventSchema.safeParse(picked);
  if (!parsed.success) {
    return null;
  }
  return Object.freeze(parsed.data);
}

/**
 * Default safe no-op telemetry sink. Callers may inject a structured logger
 * or metrics emitter that persists strictly sanitized events.
 */
export function defaultTelemetrySink() {
  // Intentionally silent by default; callers opt in to logging/metrics sinks.
}

/**
 * Sanitizes and forwards an operational telemetry event.
 * Never throws or logs raw input when the event is invalid or the sink fails.
 *
 * @param {Record<string, unknown>} rawEvent
 * @param {(event: object) => void | Promise<void>} [sink]
 * @returns {object | null} The sanitized event that was emitted, or null if invalid
 */
export function emitAiTelemetry(rawEvent, sink = defaultTelemetrySink) {
  const sanitized = sanitizeTelemetryEvent(rawEvent);
  if (!sanitized || typeof sink !== "function") {
    return null;
  }

  try {
    const maybePromise = sink(sanitized);
    if (maybePromise && typeof maybePromise.catch === "function") {
      maybePromise.catch(() => null);
    }
  } catch {
    // Telemetry failures must never impact AI request execution.
  }

  return sanitized;
}

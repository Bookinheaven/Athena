import { z } from "zod";
import { AI_ERROR_CODES, AiProviderError } from "./aiErrors.js";

export const AI_SCHEMA_LIMITS = Object.freeze({
  maxMessages: 20,
  maxMessageChars: 12000,
  maxSummaryChars: 1200,
  maxFacts: 10,
  maxFactChars: 240,
  maxFactRefs: 10,
  maxFactRefChars: 80,
  maxTaskRefsPerSuggestion: 3,
  maxSuggestions: 8,
  maxAskAthenaSuggestions: 3,
  maxSuggestionTitleChars: 120,
  maxSuggestionRationaleChars: 400,
  maxWarnings: 5,
  maxWarningChars: 240,
});

export const aiMessageSchema = z
  .object({
    role: z.enum(["system", "user", "assistant"]),
    content: z.string().trim().min(1).max(AI_SCHEMA_LIMITS.maxMessageChars),
  })
  .strict();

export const aiRequestOptionsSchema = z
  .object({
    maxOutputTokens: z.number().int().min(16).max(4096).optional(),
    temperature: z.number().finite().min(0).max(2).optional(),
    timeoutMs: z.number().int().min(500).max(60000).optional(),
  })
  .strict();

export const aiRequestSchema = z
  .object({
    feature: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[a-zA-Z0-9._-]+$/)
      .optional(),
    promptVersion: z
      .string()
      .trim()
      .min(1)
      .max(32)
      .regex(/^[a-zA-Z0-9._-]+$/)
      .optional(),
    messages: z.array(aiMessageSchema).min(1).max(AI_SCHEMA_LIMITS.maxMessages),
    context: z.record(z.string(), z.unknown()).optional(),
    options: aiRequestOptionsSchema.optional(),
  })
  .strict();

export const aiSuggestionSchema = z
  .object({
    title: z.string().trim().min(1).max(AI_SCHEMA_LIMITS.maxSuggestionTitleChars),
    rationale: z
      .string()
      .trim()
      .min(1)
      .max(AI_SCHEMA_LIMITS.maxSuggestionRationaleChars),
    priority: z.enum(["low", "medium", "high"]).optional(),
  })
  .strict();

export const aiStructuredResponseSchema = z
  .object({
    summary: z.string().trim().min(1).max(AI_SCHEMA_LIMITS.maxSummaryChars),
    facts: z
      .array(z.string().trim().min(1).max(AI_SCHEMA_LIMITS.maxFactChars))
      .max(AI_SCHEMA_LIMITS.maxFacts)
      .default([]),
    suggestions: z
      .array(aiSuggestionSchema)
      .max(AI_SCHEMA_LIMITS.maxSuggestions)
      .default([]),
    confidence: z.enum(["low", "medium", "high"]).optional(),
    warnings: z
      .array(z.string().trim().min(1).max(AI_SCHEMA_LIMITS.maxWarningChars))
      .max(AI_SCHEMA_LIMITS.maxWarnings)
      .default([]),
  })
  .strict();

/**
 * Ask Athena model output schema.
 *
 * Unlike `aiStructuredResponseSchema`, models may NOT return free-form `facts`
 * strings. Instead, models return `factRefs` pointing to backend catalog IDs;
 * the backend validates each reference and resolves authoritative facts from
 * the original allowlisted context snapshot.
 */
export const askAthenaSuggestionSchema = z
  .object({
    title: z.string().trim().min(1).max(AI_SCHEMA_LIMITS.maxSuggestionTitleChars),
    rationale: z
      .string()
      .trim()
      .min(1)
      .max(AI_SCHEMA_LIMITS.maxSuggestionRationaleChars),
    priority: z.enum(["low", "medium", "high"]).optional(),
    taskRefs: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(AI_SCHEMA_LIMITS.maxFactRefChars)
          .regex(/^[a-zA-Z0-9._:-]+$/)
      )
      .max(AI_SCHEMA_LIMITS.maxTaskRefsPerSuggestion)
      .default([]),
  })
  .strict();

export const askAthenaModelOutputSchema = z
  .object({
    summary: z.string().trim().min(1).max(AI_SCHEMA_LIMITS.maxSummaryChars),
    factRefs: z
      .array(
        z
          .string()
          .trim()
          .min(1)
          .max(AI_SCHEMA_LIMITS.maxFactRefChars)
          .regex(/^[a-zA-Z0-9._:-]+$/)
      )
      .max(AI_SCHEMA_LIMITS.maxFactRefs)
      .default([]),
    suggestions: z
      .array(askAthenaSuggestionSchema)
      .max(AI_SCHEMA_LIMITS.maxAskAthenaSuggestions)
      .default([]),
    confidence: z.enum(["low", "medium", "high"]).optional(),
    warnings: z
      .array(z.string().trim().min(1).max(AI_SCHEMA_LIMITS.maxWarningChars))
      .max(AI_SCHEMA_LIMITS.maxWarnings)
      .default([]),
  })
  .strict();

export const aiUsageSchema = z
  .object({
    inputTokens: z.number().int().nonnegative().optional(),
    outputTokens: z.number().int().nonnegative().optional(),
  })
  .strict();

/**
 * Validates an AI provider request payload before sending it to any provider.
 * Throws an explicit AiProviderError(AI_INVALID_REQUEST) on failure.
 *
 * @param {unknown} rawRequest
 * @param {string} [provider]
 */
export function parseAiRequest(rawRequest, provider = "unknown") {
  const parsed = aiRequestSchema.safeParse(rawRequest);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const detail = firstIssue
      ? `${firstIssue.path.join(".") || "request"}: ${firstIssue.message}`
      : "Invalid AI request payload.";
    throw new AiProviderError(
      AI_ERROR_CODES.AI_INVALID_REQUEST,
      `Invalid AI request (${detail}).`,
      { provider }
    );
  }
  return parsed.data;
}

/**
 * Parses and validates structured provider output strictly.
 *
 * Fails closed:
 * - Rejects null, undefined, primitives, invalid JSON, and extra unexpected keys.
 * - Does NOT attempt regex extraction or markdown fence stripping.
 * - Never includes raw model output inside the thrown error message.
 *
 * @template T
 * @param {unknown} rawOutput - Parsed object or strict JSON string from provider
 * @param {import("zod").ZodType<T>} [schema]
 * @param {{ provider?: string }} [options]
 * @returns {T}
 */
export function parseStructuredOutput(
  rawOutput,
  schema = aiStructuredResponseSchema,
  { provider = "unknown" } = {}
) {
  let candidate = rawOutput;

  if (typeof candidate === "string") {
    const trimmed = candidate.trim();
    if (!trimmed) {
      const err = new AiProviderError(
        AI_ERROR_CODES.AI_MALFORMED_OUTPUT,
        "Provider returned an empty response.",
        { provider }
      );
      err.diagnostics = { failureReason: "empty_output" };
      throw err;
    }
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      const err = new AiProviderError(
        AI_ERROR_CODES.AI_MALFORMED_OUTPUT,
        "Provider returned invalid JSON.",
        { provider }
      );
      err.diagnostics = { failureReason: "invalid_json" };
      throw err;
    }
  }

  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    const err = new AiProviderError(
      AI_ERROR_CODES.AI_MALFORMED_OUTPUT,
      "Provider response must be a JSON object matching the expected schema.",
      { provider }
    );
    err.diagnostics = { failureReason: "non_object" };
    throw err;
  }

  const parsed = schema.safeParse(candidate);
  if (!parsed.success) {
    const err = new AiProviderError(
      AI_ERROR_CODES.AI_MALFORMED_OUTPUT,
      "Provider response failed structured schema validation.",
      { provider }
    );
    err.diagnostics = {
      failureReason: "schema_mismatch",
      validationIssues: parsed.error.issues
        .slice(0, 5)
        .map((issue) => {
          const safePath = (issue.path || []).join(".").replace(/[^a-zA-Z0-9._-]/g, "_") || "$";
          const safeCode = String(issue.code || "invalid").replace(/[^a-zA-Z0-9._-]/g, "_");
          return `${safePath}:${safeCode}`.slice(0, 64);
        }),
    };
    throw err;
  }

  return parsed.data;
}

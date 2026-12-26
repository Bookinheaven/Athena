import { z } from "zod";

export const AI_PROVIDER_TYPES = Object.freeze(["disabled", "mock", "ollama"]);

export const AI_MIN_TIMEOUT_MS = 500;
export const AI_MAX_TIMEOUT_MS = 60000;
export const AI_CONCURRENCY_CLEANUP_GRACE_MS = 15000;
export const AI_DEFAULT_MAX_CONCURRENT = 2;
export const AI_DEFAULT_RATE_LIMIT_MAX = 15;
export const AI_DEFAULT_RATE_LIMIT_WINDOW = "15 m";

export const AI_DEFAULTS = Object.freeze({
  provider: "disabled",
  timeoutMs: 15000,
  maxOutputTokens: 512,
  temperature: 0.2,
  ollamaBaseUrl: "http://127.0.0.1:11434",
  ollamaModel: "qwen2.5:7b",
});

const OLLAMA_MODEL_REGEX = /^[a-zA-Z0-9._:/-]+$/;

const hasValidHttpProtocolAndNoCreds = (val) => {
  try {
    const parsed = new URL(val);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
};

const aiEnvSchema = z.object({
  AI_PROVIDER: z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined) return AI_DEFAULTS.provider;
      const normalized = val.trim().toLowerCase();
      return normalized === "" ? AI_DEFAULTS.provider : normalized;
    })
    .pipe(
      z.enum(AI_PROVIDER_TYPES, {
        error: `AI_PROVIDER must be one of: ${AI_PROVIDER_TYPES.join(", ")}`,
      })
    ),
  AI_TIMEOUT_MS: z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined || val.trim() === "") return AI_DEFAULTS.timeoutMs;
      return val.trim();
    })
    .pipe(
      z.coerce
        .number({
          error: "AI_TIMEOUT_MS must be a valid number",
        })
        .int("AI_TIMEOUT_MS must be an integer")
        .min(AI_MIN_TIMEOUT_MS, `AI_TIMEOUT_MS must be at least ${AI_MIN_TIMEOUT_MS}`)
        .max(AI_MAX_TIMEOUT_MS, `AI_TIMEOUT_MS must not exceed ${AI_MAX_TIMEOUT_MS}`)
    ),
  AI_MAX_OUTPUT_TOKENS: z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined || val.trim() === "") return AI_DEFAULTS.maxOutputTokens;
      return val.trim();
    })
    .pipe(
      z.coerce
        .number({
          error: "AI_MAX_OUTPUT_TOKENS must be a valid number",
        })
        .int("AI_MAX_OUTPUT_TOKENS must be an integer")
        .min(16, "AI_MAX_OUTPUT_TOKENS must be at least 16")
        .max(4096, "AI_MAX_OUTPUT_TOKENS must not exceed 4096")
    ),
  AI_TEMPERATURE: z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined || val.trim() === "") return AI_DEFAULTS.temperature;
      return val.trim();
    })
    .pipe(
      z.coerce
        .number({
          error: "AI_TEMPERATURE must be a valid number",
        })
        .finite("AI_TEMPERATURE must be finite")
        .min(0, "AI_TEMPERATURE must be at least 0")
        .max(2, "AI_TEMPERATURE must not exceed 2")
    ),
  OLLAMA_BASE_URL: z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined || val.trim() === "") return AI_DEFAULTS.ollamaBaseUrl;
      return val.trim().replace(/\/+$/, "");
    })
    .refine(hasValidHttpProtocolAndNoCreds, {
      message:
        "OLLAMA_BASE_URL must be a valid http:// or https:// URL without embedded credentials",
    }),
  OLLAMA_MODEL: z
    .string()
    .optional()
    .transform((val) => {
      if (val === undefined || val.trim() === "") return AI_DEFAULTS.ollamaModel;
      return val.trim();
    })
    .pipe(
      z
        .string()
        .min(1, "OLLAMA_MODEL must not be empty")
        .max(128, "OLLAMA_MODEL must not exceed 128 characters")
        .regex(
          OLLAMA_MODEL_REGEX,
          "OLLAMA_MODEL may only contain letters, numbers, '.', '_', ':', '/', '-'"
        )
    ),
});

/**
 * Validates backend-only AI provider configuration.
 *
 * Defaults strictly to `disabled`. Unsupported provider names and invalid
 * configuration fail closed at validation time. AI service reachability is
 * never checked here and is not required for normal Athena startup.
 *
 * @param {Record<string, unknown>} [rawEnv]
 * @returns {Readonly<{
 *   provider: "disabled" | "mock" | "ollama",
 *   enabled: boolean,
 *   timeoutMs: number,
 *   maxOutputTokens: number,
 *   temperature: number,
 *   ollama: Readonly<{ baseUrl: string, model: string }>
 * }>}
 */
export function parseAiConfig(rawEnv = process.env) {
  // Coerce numeric env overrides passed directly in unit tests to string cleanly
  const normalizedInput = {
    AI_PROVIDER:
      rawEnv?.AI_PROVIDER === undefined ? undefined : String(rawEnv.AI_PROVIDER),
    AI_TIMEOUT_MS:
      rawEnv?.AI_TIMEOUT_MS === undefined ? undefined : String(rawEnv.AI_TIMEOUT_MS),
    AI_MAX_OUTPUT_TOKENS:
      rawEnv?.AI_MAX_OUTPUT_TOKENS === undefined
        ? undefined
        : String(rawEnv.AI_MAX_OUTPUT_TOKENS),
    AI_TEMPERATURE:
      rawEnv?.AI_TEMPERATURE === undefined ? undefined : String(rawEnv.AI_TEMPERATURE),
    OLLAMA_BASE_URL:
      rawEnv?.OLLAMA_BASE_URL === undefined ? undefined : String(rawEnv.OLLAMA_BASE_URL),
    OLLAMA_MODEL:
      rawEnv?.OLLAMA_MODEL === undefined ? undefined : String(rawEnv.OLLAMA_MODEL),
  };

  const parsed = aiEnvSchema.safeParse(normalizedInput);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new Error(`AI configuration error:\n${formatted}`);
  }

  const data = parsed.data;
  return Object.freeze({
    provider: data.AI_PROVIDER,
    enabled: data.AI_PROVIDER !== "disabled",
    timeoutMs: data.AI_TIMEOUT_MS,
    maxOutputTokens: data.AI_MAX_OUTPUT_TOKENS,
    temperature: data.AI_TEMPERATURE,
    ollama: Object.freeze({
      baseUrl: data.OLLAMA_BASE_URL,
      model: data.OLLAMA_MODEL,
    }),
  });
}

/**
 * Returns only non-sensitive status metadata suitable for internal checks.
 * Never exposes internal base URLs, models, or credentials.
 *
 * @param {{ provider?: string, enabled?: boolean }} aiConfig
 */
export function getSafeAiStatus(aiConfig) {
  const provider =
    typeof aiConfig?.provider === "string" && AI_PROVIDER_TYPES.includes(aiConfig.provider)
      ? aiConfig.provider
      : "disabled";
  return Object.freeze({
    enabled: provider !== "disabled" && Boolean(aiConfig?.enabled),
    provider,
  });
}

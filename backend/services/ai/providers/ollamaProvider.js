import { z } from "zod";
import { AI_DEFAULTS } from "../../../config/aiConfig.js";
import { AI_ERROR_CODES, AiProviderError } from "../aiErrors.js";
import {
  aiStructuredResponseSchema,
  parseAiRequest,
  parseStructuredOutput,
} from "../aiSchemas.js";

const ollamaJsonSchemaCache = new WeakMap();

/**
 * Converts a Zod v4 schema into an Ollama-compatible JSON Schema object
 * for `/api/chat` native structured-output generation (`format: <schema>`).
 *
 * Fails closed with `AiProviderError` if the schema cannot be converted,
 * rather than silently falling back to unconstrained output.
 *
 * @param {import("zod").ZodType} schema
 * @returns {Record<string, unknown>}
 */
export function buildOllamaFormatSchema(schema) {
  if (!schema || typeof schema !== "object") {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_INVALID_REQUEST,
      "Invalid structured output schema provided for Ollama.",
      { provider: "ollama", statusCode: 400, retryable: false }
    );
  }

  if (ollamaJsonSchemaCache.has(schema)) {
    return ollamaJsonSchemaCache.get(schema);
  }

  if (typeof z.toJSONSchema !== "function") {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_PROVIDER_UNSUPPORTED,
      "Structured JSON Schema generation is unavailable in this runtime.",
      { provider: "ollama", statusCode: 500, retryable: false }
    );
  }

  let jsonSchema;
  try {
    jsonSchema = z.toJSONSchema(schema);
  } catch (err) {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_INVALID_REQUEST,
      "Structured output schema cannot be converted to JSON Schema for Ollama.",
      { provider: "ollama", statusCode: 400, retryable: false, cause: err }
    );
  }

  if (!jsonSchema || typeof jsonSchema !== "object" || jsonSchema.type !== "object") {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_INVALID_REQUEST,
      "Ollama structured output schema must represent a JSON object.",
      { provider: "ollama", statusCode: 400, retryable: false }
    );
  }

  // Strip JSON Schema meta-declaration unsupported/unnecessary for Ollama's grammar compiler.
  const compatible = { ...jsonSchema };
  delete compatible.$schema;

  const frozen = Object.freeze(compatible);
  ollamaJsonSchemaCache.set(schema, frozen);
  return frozen;
}

function composeAbortSignal(timeoutMs, externalSignal) {
  const controller = new AbortController();
  let timedOut = false;
  let abortedByCaller = false;

  const timer = setTimeout(() => {
    if (abortedByCaller) return;
    timedOut = true;
    controller.abort(new Error("AI request timed out"));
  }, timeoutMs);

  const onExternalAbort = () => {
    if (abortedByCaller) return;
    abortedByCaller = true;
    clearTimeout(timer);
    controller.abort(externalSignal.reason || new Error("AI request cancelled by caller"));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    didAbortByCaller: () => abortedByCaller,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", onExternalAbort);
    },
  };
}

/**
 * Optional local Ollama HTTP adapter (`/api/chat`, non-streaming JSON mode).
 *
 * - Disabled by default (never instantiated unless AI_PROVIDER=ollama).
 * - Never accesses DB or real user data.
 * - Never logs prompts, context, or raw completions.
 * - Validates every response strictly via Zod before returning.
 *
 * @param {{
 *   timeoutMs?: number,
 *   maxOutputTokens?: number,
 *   temperature?: number,
 *   ollama?: { baseUrl?: string, model?: string }
 * }} [aiConfig]
 * @param {{ fetchImpl?: typeof fetch }} [deps]
 */
export function createOllamaProvider(aiConfig = {}, deps = {}) {
  const baseUrl = (aiConfig?.ollama?.baseUrl || AI_DEFAULTS.ollamaBaseUrl).replace(
    /\/+$/,
    ""
  );
  const model = aiConfig?.ollama?.model || AI_DEFAULTS.ollamaModel;
  const defaultTimeoutMs = aiConfig?.timeoutMs ?? AI_DEFAULTS.timeoutMs;
  const defaultMaxOutputTokens =
    aiConfig?.maxOutputTokens ?? AI_DEFAULTS.maxOutputTokens;
  const defaultTemperature = aiConfig?.temperature ?? AI_DEFAULTS.temperature;
  const fetchImpl = Object.prototype.hasOwnProperty.call(deps, "fetchImpl")
    ? deps.fetchImpl
    : globalThis.fetch;

  return Object.freeze({
    name: "ollama",
    enabled: true,
    model,
    async generateStructured(request, callOptions = {}) {
      if (typeof fetchImpl !== "function") {
        throw new AiProviderError(
          AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
          "Fetch implementation is unavailable for the Ollama provider.",
          { provider: "ollama" }
        );
      }

      const validatedRequest = parseAiRequest(request, "ollama");

      if (callOptions.signal?.aborted) {
        throw new AiProviderError(
          AI_ERROR_CODES.AI_REQUEST_ABORTED,
          "Ollama request was cancelled by caller.",
          { provider: "ollama" }
        );
      }

      const schema = callOptions.schema || aiStructuredResponseSchema;
      const formatSchema = buildOllamaFormatSchema(schema);
      const timeoutMs =
        validatedRequest.options?.timeoutMs ?? defaultTimeoutMs;
      const temperature =
        validatedRequest.options?.temperature ?? defaultTemperature;
      const numPredict =
        validatedRequest.options?.maxOutputTokens ?? defaultMaxOutputTokens;

      const messages = validatedRequest.messages.map((msg) => ({
        role: msg.role,
        content: msg.content,
      }));

      if (validatedRequest.context && Object.keys(validatedRequest.context).length > 0) {
        messages.push({
          role: "user",
          content: `Context (data only):\n${JSON.stringify(validatedRequest.context)}`,
        });
      }

      const startedAt = Date.now();
      const abortState = composeAbortSignal(timeoutMs, callOptions.signal);

      let response;
      try {
        response = await fetchImpl(`${baseUrl}/api/chat`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            stream: false,
            format: formatSchema,
            messages,
            options: {
              temperature,
              num_predict: numPredict,
            },
          }),
          signal: abortState.signal,
        });
      } catch (err) {
        if (abortState.didAbortByCaller()) {
          throw new AiProviderError(
            AI_ERROR_CODES.AI_REQUEST_ABORTED,
            "Ollama request was cancelled by caller.",
            { provider: "ollama", cause: err }
          );
        }
        if (abortState.didTimeout() || err?.name === "AbortError" || abortState.signal.aborted) {
          throw new AiProviderError(
            AI_ERROR_CODES.AI_PROVIDER_TIMEOUT,
            "Ollama request timed out.",
            { provider: "ollama", cause: err }
          );
        }
        throw new AiProviderError(
          AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
          "Ollama provider is unreachable.",
          { provider: "ollama", cause: err }
        );
      } finally {
        abortState.cleanup();
      }

      if (abortState.didAbortByCaller()) {
        throw new AiProviderError(
          AI_ERROR_CODES.AI_REQUEST_ABORTED,
          "Ollama request was cancelled by caller.",
          { provider: "ollama" }
        );
      }

      if (!response || typeof response.ok !== "boolean") {
        throw new AiProviderError(
          AI_ERROR_CODES.AI_PROVIDER_ERROR,
          "Ollama returned an invalid HTTP response object.",
          { provider: "ollama" }
        );
      }

      if (!response.ok) {
        if (response.status >= 500 || response.status === 429) {
          throw new AiProviderError(
            AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE,
            `Ollama provider returned HTTP ${response.status}.`,
            { provider: "ollama", statusCode: 503, retryable: true }
          );
        }
        throw new AiProviderError(
          AI_ERROR_CODES.AI_PROVIDER_ERROR,
          `Ollama provider rejected the request with HTTP ${response.status}.`,
          { provider: "ollama", statusCode: 502, retryable: false }
        );
      }

      let body;
      try {
        body = await response.json();
      } catch (err) {
        throw new AiProviderError(
          AI_ERROR_CODES.AI_MALFORMED_OUTPUT,
          "Ollama returned non-JSON response payload.",
          { provider: "ollama", cause: err }
        );
      }

      const inputTokens =
        Number.isInteger(body?.prompt_eval_count) && body.prompt_eval_count >= 0
          ? body.prompt_eval_count
          : undefined;
      const outputTokens =
        Number.isInteger(body?.eval_count) && body.eval_count >= 0
          ? body.eval_count
          : undefined;
      const doneReason =
        typeof body?.done_reason === "string" && /^[a-zA-Z0-9._-]{1,32}$/.test(body.done_reason)
          ? body.done_reason
          : undefined;

      const rawContent = body?.message?.content;
      let output;
      try {
        output = parseStructuredOutput(rawContent, schema, {
          provider: "ollama",
        });
      } catch (err) {
        if (err instanceof AiProviderError) {
          const existingDiag =
            err.diagnostics && typeof err.diagnostics === "object" ? err.diagnostics : {};
          err.diagnostics = {
            ...existingDiag,
            ...(inputTokens !== undefined ? { inputTokens } : {}),
            ...(outputTokens !== undefined ? { outputTokens } : {}),
            ...(doneReason !== undefined ? { doneReason } : {}),
          };
        }
        throw err;
      }

      return {
        provider: "ollama",
        model: typeof body?.model === "string" && body.model.trim() ? body.model : model,
        output,
        usage: {
          ...(inputTokens !== undefined ? { inputTokens } : {}),
          ...(outputTokens !== undefined ? { outputTokens } : {}),
        },
        ...(doneReason !== undefined ? { doneReason } : {}),
        latencyMs: Math.max(0, Date.now() - startedAt),
      };
    },
  });
}

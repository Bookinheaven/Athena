export const AI_ERROR_CODES = Object.freeze({
  AI_DISABLED: "AI_DISABLED",
  AI_CONSENT_REQUIRED: "AI_CONSENT_REQUIRED",
  AI_RATE_LIMITED: "AI_RATE_LIMITED",
  AI_PROVIDER_UNSUPPORTED: "AI_PROVIDER_UNSUPPORTED",
  AI_PROVIDER_UNAVAILABLE: "AI_PROVIDER_UNAVAILABLE",
  AI_PROVIDER_TIMEOUT: "AI_PROVIDER_TIMEOUT",
  AI_REQUEST_ABORTED: "AI_REQUEST_ABORTED",
  AI_PROVIDER_ERROR: "AI_PROVIDER_ERROR",
  AI_INVALID_REQUEST: "AI_INVALID_REQUEST",
  AI_MALFORMED_OUTPUT: "AI_MALFORMED_OUTPUT",
});

const DEFAULT_META_BY_CODE = Object.freeze({
  [AI_ERROR_CODES.AI_DISABLED]: { statusCode: 503, retryable: false },
  [AI_ERROR_CODES.AI_CONSENT_REQUIRED]: { statusCode: 403, retryable: false },
  [AI_ERROR_CODES.AI_RATE_LIMITED]: { statusCode: 429, retryable: true },
  [AI_ERROR_CODES.AI_PROVIDER_UNSUPPORTED]: { statusCode: 400, retryable: false },
  [AI_ERROR_CODES.AI_PROVIDER_UNAVAILABLE]: { statusCode: 503, retryable: true },
  [AI_ERROR_CODES.AI_PROVIDER_TIMEOUT]: { statusCode: 504, retryable: true },
  [AI_ERROR_CODES.AI_REQUEST_ABORTED]: { statusCode: 499, retryable: false },
  [AI_ERROR_CODES.AI_PROVIDER_ERROR]: { statusCode: 502, retryable: false },
  [AI_ERROR_CODES.AI_INVALID_REQUEST]: { statusCode: 400, retryable: false },
  [AI_ERROR_CODES.AI_MALFORMED_OUTPUT]: { statusCode: 502, retryable: false },
});

/**
 * Explicit error class for AI foundation failures.
 * Never embeds prompts, raw model output, or credentials in error messages.
 */
export class AiProviderError extends Error {
  /**
   * @param {string} code - One of AI_ERROR_CODES
   * @param {string} message - Safe, non-sensitive error description
   * @param {{ provider?: string, statusCode?: number, retryable?: boolean, cause?: unknown }} [options]
   */
  constructor(code, message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    const meta = DEFAULT_META_BY_CODE[code] || { statusCode: 502, retryable: false };
    this.name = "AiProviderError";
    this.code = code || AI_ERROR_CODES.AI_PROVIDER_ERROR;
    this.provider = typeof options.provider === "string" ? options.provider : "unknown";
    this.statusCode = Number.isInteger(options.statusCode) ? options.statusCode : meta.statusCode;
    this.retryable =
      typeof options.retryable === "boolean" ? options.retryable : meta.retryable;
  }

  toSafeJSON() {
    return {
      code: this.code,
      message: this.message,
      provider: this.provider,
      retryable: this.retryable,
    };
  }
}

export function isAiProviderError(error) {
  return error instanceof AiProviderError;
}

/**
 * Deterministic context-preparation and data-minimization helpers for AI inputs.
 *
 * IMPORTANT SECURITY LIMITATION:
 * Sanitization, allowlisting, and truncation reduce accidental exposure and
 * bound payload size (data minimization). They are NOT complete protection
 * against prompt injection, jailbreaking, or semantic manipulation inside
 * untrusted text fields. Always validate outputs strictly and enforce
 * authorization/allowlists on the server outside the model.
 */

import { AI_ERROR_CODES, AiProviderError } from "./aiErrors.js";

export const CONTEXT_LIMITS = Object.freeze({
  maxKeys: 32,
  maxDepth: 3,
  maxArrayLength: 25,
  maxStringLength: 500,
  maxTotalBytes: 8192,
});

const FORBIDDEN_PROTOTYPE_KEYS = new Set(["__proto__", "constructor", "prototype"]);

// Defense-in-depth blocklist evaluated on normalized lowercase keys (strips '_' and '-')
const SENSITIVE_KEY_FRAGMENTS = Object.freeze([
  "password",
  "passwd",
  "secret",
  "token",
  "cookie",
  "sessionid",
  "authsession",
  "authorization",
  "bearer",
  "credential",
  "apikey",
  "privatekey",
  "publickey",
  "csrf",
  "xsrf",
  "otp",
  "hmac",
  "databaseurl",
  "directurl",
  "redisurl",
  "upstash",
  "brevo",
  "env",
  "ssn",
  "creditcard",
]);

const SENSITIVE_EXACT_NORMALIZED_KEYS = new Set([
  "auth",
  "session",
  "sessions",
  "cookies",
  "headers",
  "email",
  "phone",
  "salt",
  "hash",
  "passwordhash",
]);

const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Returns true if a key name looks like auth material, credentials, cookies,
 * tokens, secrets, or sensitive connection metadata.
 *
 * @param {string} key
 */
export function isSensitiveKey(key) {
  if (typeof key !== "string") return true;
  if (FORBIDDEN_PROTOTYPE_KEYS.has(key)) return true;

  const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!normalized) return true;
  if (SENSITIVE_EXACT_NORMALIZED_KEYS.has(normalized)) return true;

  return SENSITIVE_KEY_FRAGMENTS.some((fragment) => normalized.includes(fragment));
}

function truncateUtf16Safe(str, maxLength) {
  if (str.length <= maxLength) return str;
  if (maxLength <= 0) return "";
  let end = maxLength;
  const code = str.charCodeAt(end - 1);
  // Avoid splitting a UTF-16 high surrogate from its low surrogate
  if (code >= 0xd800 && code <= 0xdbff) {
    end -= 1;
  }
  return str.slice(0, end);
}

/**
 * Removes control characters (preserving tabs/newlines), normalizes line endings,
 * trims whitespace, and applies deterministic length truncation.
 *
 * NOTE: Data minimization only — NOT complete prompt-injection protection.
 *
 * @param {unknown} value
 * @param {number} [maxLength]
 * @returns {{ value: string, truncated: boolean }}
 */
export function sanitizeText(value, maxLength = CONTEXT_LIMITS.maxStringLength) {
  if (typeof value !== "string") {
    return { value: "", truncated: false };
  }

  const normalized = value
    .replace(/\r\n?/g, "\n")
    .replace(CONTROL_CHARS_REGEX, "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  if (normalized.length <= maxLength) {
    return { value: normalized, truncated: false };
  }

  return { value: truncateUtf16Safe(normalized, maxLength), truncated: true };
}

function normalizeLimits(overrides = {}) {
  const pickPositiveInt = (val, fallback, max) => {
    if (!Number.isInteger(val) || val < 1) return fallback;
    return Math.min(val, max);
  };

  return {
    maxKeys: pickPositiveInt(overrides.maxKeys, CONTEXT_LIMITS.maxKeys, 200),
    maxDepth: pickPositiveInt(overrides.maxDepth, CONTEXT_LIMITS.maxDepth, 8),
    maxArrayLength: pickPositiveInt(
      overrides.maxArrayLength,
      CONTEXT_LIMITS.maxArrayLength,
      100
    ),
    maxStringLength: pickPositiveInt(
      overrides.maxStringLength,
      CONTEXT_LIMITS.maxStringLength,
      4000
    ),
    maxTotalBytes: pickPositiveInt(
      overrides.maxTotalBytes,
      CONTEXT_LIMITS.maxTotalBytes,
      65536
    ),
  };
}

function normalizeAllowlistSpec(allowlist) {
  if (allowlist instanceof Set) {
    const map = {};
    for (const key of allowlist) {
      if (typeof key === "string" && key.trim()) {
        map[key] = true;
      }
    }
    return map;
  }

  if (Array.isArray(allowlist)) {
    const map = {};
    for (const key of allowlist) {
      if (typeof key === "string" && key.trim()) {
        map[key] = true;
      }
    }
    return map;
  }

  if (allowlist && typeof allowlist === "object" && !Array.isArray(allowlist)) {
    return allowlist;
  }

  return null;
}

function sanitizeValue(value, spec, limits, depth, state, pathLabel, seen) {
  if (value === null || value === undefined) return value;

  if (typeof value === "boolean") return value;

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : undefined;
  }

  if (typeof value === "string") {
    const maxLen =
      spec && typeof spec === "object" && Number.isInteger(spec.maxLength) && spec.maxLength > 0
        ? Math.min(spec.maxLength, limits.maxStringLength)
        : limits.maxStringLength;
    const cleaned = sanitizeText(value, maxLen);
    if (cleaned.truncated) state.truncated = true;
    return cleaned.value;
  }

  if (typeof value !== "object") {
    // Reject functions, symbols, bigints
    return undefined;
  }

  if (seen.has(value)) {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_INVALID_REQUEST,
      "AI context must not contain circular references."
    );
  }

  if (depth >= limits.maxDepth) {
    state.truncated = true;
    return undefined;
  }

  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const maxItems =
        spec && typeof spec === "object" && Number.isInteger(spec.maxItems) && spec.maxItems > 0
          ? Math.min(spec.maxItems, limits.maxArrayLength)
          : limits.maxArrayLength;
      const nestedSpec =
        spec && typeof spec === "object" && spec.items ? spec.items : spec;

      const slice = value.slice(0, maxItems);
      if (value.length > maxItems) state.truncated = true;

      const out = [];
      for (const item of slice) {
        const cleanedItem = sanitizeValue(
          item,
          nestedSpec,
          limits,
          depth + 1,
          state,
          `${pathLabel}[]`,
          seen
        );
        if (cleanedItem !== undefined) {
          out.push(cleanedItem);
        }
      }
      return out;
    }

    // Plain object: ONLY allow explicit nested allowlist specs
    const nestedAllow =
      spec && typeof spec === "object" && spec.allow && typeof spec.allow === "object"
        ? normalizeAllowlistSpec(spec.allow)
        : Array.isArray(spec) || spec instanceof Set
          ? normalizeAllowlistSpec(spec)
          : null;

    if (!nestedAllow || Object.keys(nestedAllow).length === 0) {
      // Never blindly serialize nested objects without an explicit allowlist
      state.droppedKeys.push(pathLabel);
      return undefined;
    }

    const out = {};
    let kept = 0;
    for (const [key, childVal] of Object.entries(value)) {
      const fullKey = pathLabel ? `${pathLabel}.${key}` : key;
      if (FORBIDDEN_PROTOTYPE_KEYS.has(key)) {
        state.excludedSensitiveKeys.push(fullKey);
        continue;
      }
      if (isSensitiveKey(key)) {
        state.excludedSensitiveKeys.push(fullKey);
        continue;
      }
      if (!Object.prototype.hasOwnProperty.call(nestedAllow, key) || !nestedAllow[key]) {
        state.droppedKeys.push(fullKey);
        continue;
      }
      if (kept >= limits.maxKeys) {
        state.truncated = true;
        state.droppedKeys.push(fullKey);
        continue;
      }

      const cleanedChild = sanitizeValue(
        childVal,
        nestedAllow[key],
        limits,
        depth + 1,
        state,
        fullKey,
        seen
      );
      if (cleanedChild !== undefined) {
        out[key] = cleanedChild;
        kept += 1;
        state.includedKeys.push(fullKey);
      }
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/**
 * Prepares a strictly allowlisted, sanitized, and byte-bounded context object
 * suitable for inclusion in an AI request.
 *
 * - Requires an explicit allowlist (throws if omitted/empty).
 * - Blocks sensitive auth/credential keys even if mistakenly allowlisted.
 * - Rejects circular references and prototype-polluting keys.
 * - Enforces key count, nesting depth, array length, string length, and total UTF-8 byte cap.
 *
 * NOTE: Sanitization and truncation are data-minimization measures, NOT complete
 * prompt-injection protection.
 *
 * @param {unknown} input
 * @param {string[] | Set<string> | Record<string, unknown>} allowlist
 * @param {Partial<typeof CONTEXT_LIMITS>} [limitOverrides]
 */
export function prepareAllowlistedContext(input, allowlist, limitOverrides = {}) {
  const rootAllow = normalizeAllowlistSpec(allowlist);
  if (!rootAllow || Object.keys(rootAllow).length === 0) {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_INVALID_REQUEST,
      "An explicit non-empty allowlist is required to prepare AI context."
    );
  }

  if (input === null || input === undefined) {
    return {
      context: {},
      meta: {
        includedKeys: [],
        droppedKeys: [],
        excludedSensitiveKeys: [],
        truncated: false,
        byteLength: 2,
      },
    };
  }

  if (typeof input !== "object" || Array.isArray(input)) {
    throw new AiProviderError(
      AI_ERROR_CODES.AI_INVALID_REQUEST,
      "AI context input must be a plain object."
    );
  }

  const limits = normalizeLimits(limitOverrides);
  const state = {
    includedKeys: [],
    droppedKeys: [],
    excludedSensitiveKeys: [],
    truncated: false,
  };
  const seen = new WeakSet([input]);
  const result = {};
  let topKeysKept = 0;

  for (const [key, rawValue] of Object.entries(input)) {
    if (FORBIDDEN_PROTOTYPE_KEYS.has(key) || isSensitiveKey(key)) {
      state.excludedSensitiveKeys.push(key);
      continue;
    }

    if (!Object.prototype.hasOwnProperty.call(rootAllow, key) || !rootAllow[key]) {
      state.droppedKeys.push(key);
      continue;
    }

    if (topKeysKept >= limits.maxKeys) {
      state.truncated = true;
      state.droppedKeys.push(key);
      continue;
    }

    const cleaned = sanitizeValue(
      rawValue,
      rootAllow[key],
      limits,
      1,
      state,
      key,
      seen
    );
    if (cleaned === undefined) {
      continue;
    }

    // Enforce total serialized UTF-8 byte budget deterministically
    const tentative = { ...result, [key]: cleaned };
    const tentativeBytes = Buffer.byteLength(JSON.stringify(tentative), "utf8");
    if (tentativeBytes > limits.maxTotalBytes) {
      state.truncated = true;
      state.droppedKeys.push(key);
      continue;
    }

    result[key] = cleaned;
    topKeysKept += 1;
    state.includedKeys.push(key);
  }

  const byteLength = Buffer.byteLength(JSON.stringify(result), "utf8");

  return {
    context: result,
    meta: {
      includedKeys: state.includedKeys,
      droppedKeys: state.droppedKeys,
      excludedSensitiveKeys: state.excludedSensitiveKeys,
      truncated: state.truncated,
      byteLength,
    },
  };
}

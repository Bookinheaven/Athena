const DEFAULT_RETRY_DELAY_MS = 500;
const DEFAULT_SAFE_RETRIES = 3;
const DEFAULT_TIMEOUT_MS = 15000;

const SAFE_GENERIC_SERVER_ERROR = "Something went wrong on our end. Please try again.";
const SAFE_GENERIC_NETWORK_ERROR = "Unable to connect to the server. Please check your connection and try again.";
const SAFE_GENERIC_TIMEOUT_ERROR = "The request timed out. Please try again.";
const SAFE_GENERIC_CLIENT_ERROR = "Request failed.";

export const SAFE_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const PUBLIC_OR_SWITCH_ENDPOINTS = [
  "/auth/login",
  "/auth/register",
  "/auth/verify-email",
  "/auth/resend-code",
  "/auth/request-password-reset",
  "/auth/reset-password",
  "/auth/switch-account",
  "/auth/accounts",
];

const _inMemoryAuthState = {
  csrfToken: null,
  groupCsrfToken: null,
  activeAccountId: null,
  onUnauthorized: null,
};

export function setCsrfTokens({ csrfToken, groupCsrfToken } = {}) {
  if (csrfToken !== undefined) {
    _inMemoryAuthState.csrfToken = csrfToken || null;
  }
  if (groupCsrfToken !== undefined) {
    _inMemoryAuthState.groupCsrfToken = groupCsrfToken || null;
  }
}

export function clearInMemoryAuthState({ clearGroup = false } = {}) {
  _inMemoryAuthState.csrfToken = null;
  _inMemoryAuthState.activeAccountId = null;
  if (clearGroup) {
    _inMemoryAuthState.groupCsrfToken = null;
  }
}

export function setActiveAccountId(accountId) {
  _inMemoryAuthState.activeAccountId = accountId ? String(accountId) : null;
}

export function getActiveAccountId() {
  return _inMemoryAuthState.activeAccountId;
}

export function setOnUnauthorizedHandler(handler) {
  _inMemoryAuthState.onUnauthorized = typeof handler === "function" ? handler : null;
}

export function getInMemoryCsrfState() {
  return {
    csrfToken: _inMemoryAuthState.csrfToken,
    groupCsrfToken: _inMemoryAuthState.groupCsrfToken,
    activeAccountId: _inMemoryAuthState.activeAccountId,
  };
}

function isGroupCsrfEndpoint(endpoint = "") {
  return (
    endpoint.startsWith("/auth/switch-account") ||
    endpoint.startsWith("/auth/accounts/")
  );
}

function shouldOmitActiveAccountHeader(endpoint = "") {
  return PUBLIC_OR_SWITCH_ENDPOINTS.some((prefix) => endpoint.startsWith(prefix));
}

function toElectronBrokerPath(endpoint = "") {
  if (endpoint.startsWith("/api/")) return endpoint;
  return endpoint.startsWith("/") ? `/api${endpoint}` : `/api/${endpoint}`;
}

function resolveUserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function toHeaderEntries(headersInput) {
  if (!headersInput) return [];
  if (typeof Headers !== "undefined" && headersInput instanceof Headers) {
    return Array.from(headersInput.entries());
  }
  if (Array.isArray(headersInput)) {
    return headersInput.filter((pair) => Array.isArray(pair) && pair.length >= 2);
  }
  if (typeof headersInput === "object") {
    return Object.entries(headersInput);
  }
  return [];
}

function mergeHeaders(defaultHeaders, customHeaders, { isFormData = false } = {}) {
  const merged = new Map();

  for (const [key, value] of toHeaderEntries(defaultHeaders)) {
    if (value === undefined || value === null) continue;
    merged.set(String(key).toLowerCase(), { key: String(key), value: String(value) });
  }

  for (const [key, value] of toHeaderEntries(customHeaders)) {
    const normalizedKey = String(key).toLowerCase();
    if (value === undefined || value === null) {
      merged.delete(normalizedKey);
      continue;
    }
    merged.set(normalizedKey, { key: String(key), value: String(value) });
  }

  if (isFormData) {
    merged.delete("content-type");
  }

  const result = {};
  for (const { key, value } of merged.values()) {
    result[key] = value;
  }
  return result;
}

function isFormDataBody(body) {
  return typeof FormData !== "undefined" && body instanceof FormData;
}

function isPassThroughBody(body) {
  if (body == null || typeof body === "string") return true;
  if (isFormDataBody(body)) return true;
  if (typeof Blob !== "undefined" && body instanceof Blob) return true;
  if (typeof URLSearchParams !== "undefined" && body instanceof URLSearchParams) return true;
  if (typeof ArrayBuffer !== "undefined" && (body instanceof ArrayBuffer || ArrayBuffer.isView(body))) {
    return true;
  }
  if (typeof ReadableStream !== "undefined" && body instanceof ReadableStream) return true;
  return false;
}

function isTransientStatus(status) {
  return status >= 500 && status !== 501 && status !== 505;
}

function createAbortError(reason) {
  if (reason instanceof Error && reason.name === "AbortError") {
    return reason;
  }
  const err = new Error("Request cancelled.");
  err.name = "AbortError";
  return err;
}

function createTimeoutError() {
  const err = new Error(SAFE_GENERIC_TIMEOUT_ERROR);
  err.name = "TimeoutError";
  err.isTimeout = true;
  return err;
}

function sanitizeNetworkOrRuntimeError(rawError) {
  if (rawError?.status !== undefined || rawError?.isTimeout || rawError?.name === "AbortError") {
    return rawError;
  }
  if (typeof console !== "undefined" && typeof console.error === "function") {
    console.error("[RequestService] Request error:", rawError?.message || rawError);
  }
  const sanitized = new Error(SAFE_GENERIC_NETWORK_ERROR);
  sanitized.isNetworkError = true;
  return sanitized;
}

function sanitizeClientMessage(rawMessage) {
  if (typeof rawMessage !== "string") return SAFE_GENERIC_CLIENT_ERROR;
  const trimmed = rawMessage.trim();
  if (!trimmed) return SAFE_GENERIC_CLIENT_ERROR;
  // Never expose stack traces, SQL states, or driver diagnostics even if mistakenly returned on 4xx
  if (/\bat\s+\S+\s+\(|Failed query:|SQLSTATE|ECONNREFUSED|TypeError:|ReferenceError:/i.test(trimmed)) {
    return SAFE_GENERIC_CLIENT_ERROR;
  }
  return trimmed;
}

function getHeaderValue(headersObj, targetName) {
  const lower = targetName.toLowerCase();
  for (const [key, value] of Object.entries(headersObj)) {
    if (key.toLowerCase() === lower && typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return "";
}

function resolveRetryPolicy(method, retryOptions = {}, mergedHeaders = {}, defaults = {}) {
  const requestedRetries =
    typeof retryOptions?.retries === "number" && Number.isFinite(retryOptions.retries)
      ? Math.max(0, Math.floor(retryOptions.retries))
      : undefined;

  const retryDelay =
    typeof retryOptions?.retryDelay === "number" && Number.isFinite(retryOptions.retryDelay)
      ? Math.max(0, retryOptions.retryDelay)
      : (defaults.retryDelay ?? DEFAULT_RETRY_DELAY_MS);

  const retryOnTimeout = Boolean(retryOptions?.retryOnTimeout);

  if (SAFE_HTTP_METHODS.has(method)) {
    return {
      maxRetries: requestedRetries ?? defaults.retries ?? DEFAULT_SAFE_RETRIES,
      retryDelay,
      retryOnTimeout,
      idempotencyKey: null,
    };
  }

  // Never retry unsafe mutations unless caller explicitly opts in with an Idempotency-Key.
  if (retryOptions?.allowUnsafeRetry === true) {
    const rawKey =
      typeof retryOptions.idempotencyKey === "string" && retryOptions.idempotencyKey.trim()
        ? retryOptions.idempotencyKey.trim()
        : getHeaderValue(mergedHeaders, "Idempotency-Key");

    if (!rawKey) {
      throw new Error(
        `Retrying non-idempotent ${method} requests requires a non-empty Idempotency-Key.`
      );
    }

    return {
      maxRetries: requestedRetries ?? defaults.retries ?? DEFAULT_SAFE_RETRIES,
      retryDelay,
      retryOnTimeout,
      idempotencyKey: rawKey,
    };
  }

  return {
    maxRetries: 0,
    retryDelay,
    retryOnTimeout: false,
    idempotencyKey: null,
  };
}

export default class RequestService {
  constructor(config = {}) {
    this.baseUrl =
      config.baseUrl ??
      (typeof import.meta !== "undefined" && import.meta.env?.VITE_API_URL) ??
      "";
    this.defaultRetries =
      typeof config.retries === "number" && Number.isFinite(config.retries)
        ? Math.max(0, Math.floor(config.retries))
        : DEFAULT_SAFE_RETRIES;
    this.defaultRetryDelay =
      typeof config.retryDelay === "number" && Number.isFinite(config.retryDelay)
        ? Math.max(0, config.retryDelay)
        : DEFAULT_RETRY_DELAY_MS;
    this.defaultTimeoutMs =
      config.timeoutMs === null || config.timeoutMs === false
        ? null
        : typeof config.timeoutMs === "number" && Number.isFinite(config.timeoutMs) && config.timeoutMs > 0
          ? config.timeoutMs
          : DEFAULT_TIMEOUT_MS;
    this._customFetch = typeof config.fetchImpl === "function" ? config.fetchImpl : null;
    this.isDevelopment =
      typeof config.isDevelopment === "boolean"
        ? config.isDevelopment
        : typeof import.meta !== "undefined" && import.meta.env?.MODE === "development";
  }

  async request(endpoint, options = {}, retryOptions = {}) {
    const url = `${this.baseUrl}${endpoint}`;
    const {
      headers: callerHeaders,
      signal: callerSignal,
      timeoutMs: optionTimeoutMs,
      ...restOptions
    } = options;

    const method = String(restOptions.method || "GET").toUpperCase();
    const rawBody = restOptions.body;
    const isFormData = isFormDataBody(rawBody);
    const body = isPassThroughBody(rawBody) ? rawBody : JSON.stringify(rawBody);

    const defaultHeaders = {
      "x-timezone": resolveUserTimezone(),
      ...(isFormData ? {} : { "Content-Type": "application/json" }),
    };

    if (
      !SAFE_HTTP_METHODS.has(method) &&
      !getHeaderValue(callerHeaders || {}, "X-CSRF-Token")
    ) {
      const tokenToAttach = isGroupCsrfEndpoint(endpoint)
        ? _inMemoryAuthState.groupCsrfToken || _inMemoryAuthState.csrfToken
        : _inMemoryAuthState.csrfToken;
      if (tokenToAttach) {
        defaultHeaders["X-CSRF-Token"] = tokenToAttach;
      }
    }

    if (
      _inMemoryAuthState.activeAccountId &&
      !shouldOmitActiveAccountHeader(endpoint) &&
      !getHeaderValue(callerHeaders || {}, "x-account-id")
    ) {
      defaultHeaders["x-account-id"] = _inMemoryAuthState.activeAccountId;
    }

    const headers = mergeHeaders(defaultHeaders, callerHeaders, { isFormData });

    const policy = resolveRetryPolicy(method, retryOptions, headers, {
      retries: this.defaultRetries,
      retryDelay: this.defaultRetryDelay,
    });

    if (policy.idempotencyKey && !getHeaderValue(headers, "Idempotency-Key")) {
      headers["Idempotency-Key"] = policy.idempotencyKey;
    }

    const rawTimeout = retryOptions?.timeoutMs !== undefined ? retryOptions.timeoutMs : optionTimeoutMs;
    const effectiveTimeoutMs =
      rawTimeout === null || rawTimeout === false
        ? null
        : typeof rawTimeout === "number" && Number.isFinite(rawTimeout) && rawTimeout > 0
          ? rawTimeout
          : this.defaultTimeoutMs;

    const customFetch = this._customFetch;
    const useElectronBroker =
      !customFetch &&
      typeof window !== "undefined" &&
      typeof window.electronAPI?.apiRequest === "function";
    const invokeFetch = customFetch || ((...args) => globalThis.fetch(...args));

    let attempt = 0;

    while (attempt <= policy.maxRetries) {
      if (callerSignal?.aborted) {
        throw createAbortError(callerSignal.reason);
      }

      const attemptController = new AbortController();
      let timedOut = false;
      let callerAborted = false;
      let timeoutHandle = null;
      let onCallerAbort = null;

      if (callerSignal) {
        onCallerAbort = () => {
          callerAborted = true;
          attemptController.abort(callerSignal.reason);
        };
        callerSignal.addEventListener("abort", onCallerAbort, { once: true });
      }

      if (effectiveTimeoutMs !== null) {
        timeoutHandle = setTimeout(() => {
          timedOut = true;
          attemptController.abort(createTimeoutError());
        }, effectiveTimeoutMs);
      }

      try {
        let status;
        let ok;
        let data;

        if (useElectronBroker) {
          const brokerHeaders = { ...headers };
          delete brokerHeaders["x-csrf-token"];
          delete brokerHeaders["X-CSRF-Token"];

          const canCancelBroker =
            typeof window.electronAPI.cancelApiRequest === "function";
          const brokerRequestId =
            canCancelBroker && (callerSignal || effectiveTimeoutMs !== null)
              ? typeof globalThis.crypto?.randomUUID === "function"
                ? globalThis.crypto.randomUUID()
                : `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
              : undefined;

          let cancelSent = false;
          const sendBrokerCancel = () => {
            if (!brokerRequestId || cancelSent) return;
            cancelSent = true;
            Promise.resolve(window.electronAPI.cancelApiRequest(brokerRequestId)).catch(() => null);
          };

          if (brokerRequestId) {
            attemptController.signal.addEventListener("abort", sendBrokerCancel, { once: true });
          }

          let brokerRes;
          try {
            brokerRes = await window.electronAPI.apiRequest({
              path: toElectronBrokerPath(endpoint),
              method,
              headers: brokerHeaders,
              body: rawBody,
              ...(brokerRequestId ? { requestId: brokerRequestId } : {}),
            });
          } finally {
            if (brokerRequestId) {
              attemptController.signal.removeEventListener("abort", sendBrokerCancel);
            }
          }

          status = Number(brokerRes?.status ?? (brokerRes?.ok ? 200 : 500));
          ok = Boolean(brokerRes?.ok) && status >= 200 && status < 300;
          data = brokerRes?.data ?? null;
        } else {
          const fetchConfig = {
            credentials: "include",
            ...restOptions,
            method,
            headers,
            body,
            signal: attemptController.signal,
          };

          const response = await invokeFetch(url, fetchConfig);
          status = response.status;
          ok = response.ok;
          data = await response.json().catch(() => null);
        }

        if (!ok) {
          if (
            (status === 401 ||
              (status === 409 &&
                (data?.code === "ACCOUNT_CONTEXT_MISMATCH" || data?.code === "ACCOUNT_MISMATCH"))) &&
            !shouldOmitActiveAccountHeader(endpoint)
          ) {
            _inMemoryAuthState.onUnauthorized?.({
              status,
              endpoint,
              code: data?.code,
              data,
            });
          }

          const isClientErr = status < 500;
          const fallbackMsg = isClientErr ? SAFE_GENERIC_CLIENT_ERROR : SAFE_GENERIC_SERVER_ERROR;
          const message = this.isDevelopment
            ? (typeof data?.message === "string" && data.message.trim() ? data.message : fallbackMsg)
            : isClientErr
              ? sanitizeClientMessage(data?.message)
              : SAFE_GENERIC_SERVER_ERROR;

          const httpError = new Error(message);
          httpError.status = status;
          httpError.code = data?.code;
          if (isClientErr && data && typeof data === "object") {
            httpError.data = data;
          }
          if (!isTransientStatus(status)) {
            httpError.isClientError = isClientErr;
            httpError.isNonRetryable = true;
          }
          throw httpError;
        }

        return data;
      } catch (error) {
        let resolvedError = error;
        if (callerAborted || callerSignal?.aborted) {
          resolvedError = createAbortError(callerSignal?.reason);
        } else if (timedOut) {
          resolvedError = createTimeoutError();
        } else if (!this.isDevelopment) {
          resolvedError = sanitizeNetworkOrRuntimeError(error);
        }

        const shouldStopRetrying =
          callerAborted ||
          callerSignal?.aborted ||
          resolvedError?.isClientError ||
          resolvedError?.isNonRetryable ||
          resolvedError?.name === "AbortError" ||
          (resolvedError?.isTimeout && !policy.retryOnTimeout) ||
          attempt >= policy.maxRetries;

        if (shouldStopRetrying) {
          throw resolvedError;
        }

        const delay = policy.retryDelay * Math.pow(2, attempt);
        await this.sleep(delay);
        attempt++;
      } finally {
        if (timeoutHandle !== null) {
          clearTimeout(timeoutHandle);
        }
        if (callerSignal && onCallerAbort) {
          callerSignal.removeEventListener("abort", onCallerAbort);
        }
      }
    }
  }

  sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

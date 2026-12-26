const path = require("path");
const fsModule = require("fs");

const MAX_LINKED_ACCOUNTS = 5;
const ALLOWED_HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const SAFE_API_PATH_REGEX = /^\/api\/[a-zA-Z0-9/_-]+(\?[a-zA-Z0-9_=&.%+-]*)?$/;

const FORBIDDEN_CALLER_HEADERS = new Set([
  "authorization",
  "cookie",
  "origin",
  "referer",
  "host",
  "sec-fetch-site",
  "sec-fetch-mode",
  "sec-fetch-dest",
]);

function normalizeApiBaseUrl(rawUrl, isPackaged) {
  const candidate = String(rawUrl || "").trim() || "http://localhost:5000";
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("Invalid ELECTRON_API_BASE_URL configuration.");
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("API base URL must use http:// or https://.");
  }

  if (isPackaged && parsed.protocol !== "https:") {
    throw new Error("Packaged desktop builds require an https:// API base URL.");
  }

  let pathname = parsed.pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/api")) {
    pathname = pathname.slice(0, -4);
  }

  return `${parsed.origin}${pathname}`;
}

function validateApiPath(reqPath) {
  if (typeof reqPath !== "string") return false;
  if (reqPath.includes("..") || reqPath.includes("//")) return false;
  return SAFE_API_PATH_REGEX.test(reqPath);
}

function stripSensitiveFields(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    return obj;
  }
  const clone = { ...obj };
  delete clone.sessionToken;
  delete clone.token;
  delete clone.rawToken;
  return clone;
}

function emptyVault() {
  return {
    version: 1,
    activeUserId: null,
    accounts: {},
  };
}

function resolveUserTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function sanitizeIncomingHeaders(rawHeaders) {
  const out = {};
  if (!rawHeaders || typeof rawHeaders !== "object" || Array.isArray(rawHeaders)) {
    return out;
  }
  for (const [k, v] of Object.entries(rawHeaders)) {
    const key = String(k).trim();
    const lower = key.toLowerCase();
    if (!key || FORBIDDEN_CALLER_HEADERS.has(lower)) continue;
    if (v === undefined || v === null) continue;
    out[key] = String(v);
  }
  return out;
}

function createAuthBroker(options = {}) {
  const safeStorage = options.safeStorage;
  const net = options.net;
  const fs = options.fs || fsModule;
  const isPackaged = Boolean(options.isPackaged);
  const platform = options.platform || process.platform;
  const clientPlatform = options.clientPlatform || `electron-${platform}`;
  const userDataPath = options.userDataPath || "";
  const vaultFilePath = options.vaultFilePath || (userDataPath ? path.join(userDataPath, "auth-vault.json") : "");
  const apiBaseUrl = normalizeApiBaseUrl(
    options.apiBaseUrl || process.env.ELECTRON_API_BASE_URL || process.env.VITE_API_URL,
    isPackaged
  );

  let initialized = false;
  let persistentStorageAvailable = false;
  let vault = emptyVault();

  async function detectEncryptionSupport() {
    if (!safeStorage) return false;
    let available = false;
    if (typeof safeStorage.isAsyncEncryptionAvailable === "function") {
      available = Boolean(await safeStorage.isAsyncEncryptionAvailable());
    } else if (typeof safeStorage.isEncryptionAvailable === "function") {
      available = Boolean(safeStorage.isEncryptionAvailable());
    }

    if (!available) return false;

    if (platform === "linux" && typeof safeStorage.getSelectedStorageBackend === "function") {
      const backend = String(safeStorage.getSelectedStorageBackend() || "").trim();
      if (!backend || backend === "basic_text" || backend === "unknown") {
        return false;
      }
    }

    return (
      typeof safeStorage.encryptStringAsync === "function" &&
      typeof safeStorage.decryptStringAsync === "function"
    );
  }

  async function saveVault() {
    if (!persistentStorageAvailable || !vaultFilePath) {
      return;
    }

    const serialized = JSON.stringify(vault);
    const cipherBuf = await safeStorage.encryptStringAsync(serialized);
    const payload = JSON.stringify({
      version: 1,
      cipher: Buffer.from(cipherBuf).toString("base64"),
    });

    const dir = path.dirname(vaultFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    }
    const tmpPath = `${vaultFilePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, vaultFilePath);
    try {
      fs.chmodSync(vaultFilePath, 0o600);
    } catch {
      // ignore chmod failures on filesystems without POSIX perms
    }
  }

  async function loadVaultFromDisk() {
    if (!persistentStorageAvailable || !vaultFilePath || !fs.existsSync(vaultFilePath)) {
      vault = emptyVault();
      return;
    }

    try {
      const rawFile = fs.readFileSync(vaultFilePath, "utf8");
      const parsedWrapper = JSON.parse(rawFile);
      if (!parsedWrapper || typeof parsedWrapper.cipher !== "string") {
        vault = emptyVault();
        return;
      }

      const decrypted = await safeStorage.decryptStringAsync(
        Buffer.from(parsedWrapper.cipher, "base64")
      );
      const plaintext = typeof decrypted === "string" ? decrypted : decrypted?.result;
      const shouldReEncrypt = Boolean(
        decrypted && typeof decrypted === "object" && decrypted.shouldReEncrypt
      );

      if (typeof plaintext !== "string" || !plaintext.trim()) {
        vault = emptyVault();
        return;
      }

      const decoded = JSON.parse(plaintext);
      vault = {
        version: 1,
        activeUserId: decoded?.activeUserId ? String(decoded.activeUserId) : null,
        accounts: decoded?.accounts && typeof decoded.accounts === "object" ? decoded.accounts : {},
      };

      if (shouldReEncrypt) {
        await saveVault();
      }
    } catch {
      vault = emptyVault();
    }
  }

  async function init() {
    if (initialized) return { persistentStorageAvailable };
    persistentStorageAvailable = await detectEncryptionSupport();
    if (persistentStorageAvailable) {
      await loadVaultFromDisk();
    } else {
      vault = emptyVault();
    }
    initialized = true;
    return { persistentStorageAvailable };
  }

const SAFE_REQUEST_ID_REGEX = /^[a-zA-Z0-9._-]{1,64}$/;

  const inFlightRequests = new Map();

  function normalizeRequestId(raw) {
    return typeof raw === "string" && SAFE_REQUEST_ID_REGEX.test(raw) ? raw : null;
  }

  function makeRequestKey(senderId, requestId) {
    if (senderId === null || senderId === undefined) return null;
    const cleanId = normalizeRequestId(requestId);
    if (!cleanId) return null;
    return `${String(senderId)}:${cleanId}`;
  }

  async function sendPinnedRequest(
    reqPath,
    { method = "GET", headers = {}, body, bearerToken, signal } = {}
  ) {
    if (!validateApiPath(reqPath)) {
      return {
        ok: false,
        status: 400,
        data: { success: false, code: "INVALID_API_PATH", message: "Disallowed API path." },
      };
    }

    const cleanMethod = String(method || "GET").toUpperCase();
    if (!ALLOWED_HTTP_METHODS.has(cleanMethod)) {
      return {
        ok: false,
        status: 405,
        data: { success: false, code: "INVALID_HTTP_METHOD", message: "Disallowed HTTP method." },
      };
    }

    const finalHeaders = {
      "x-timezone": resolveUserTimezone(),
      ...sanitizeIncomingHeaders(headers),
      "x-client-platform": clientPlatform,
    };

    if (bearerToken) {
      finalHeaders.Authorization = `Bearer ${bearerToken}`;
    }

    let serializedBody;
    if (body !== undefined && cleanMethod !== "GET") {
      if (typeof body === "string") {
        serializedBody = body;
      } else {
        serializedBody = JSON.stringify(body);
        if (!finalHeaders["Content-Type"] && !finalHeaders["content-type"]) {
          finalHeaders["Content-Type"] = "application/json";
        }
      }
    }

    const targetUrl = `${apiBaseUrl}${reqPath}`;
    const response = await net.fetch(targetUrl, {
      method: cleanMethod,
      headers: finalHeaders,
      body: serializedBody,
      credentials: "omit",
      ...(signal ? { signal } : {}),
    });

    const parsedData = await response.json().catch(() => null);
    return {
      ok: Boolean(response.ok),
      status: Number(response.status || 500),
      data: parsedData,
    };
  }

  function getActiveEntry() {
    if (!vault.activeUserId) return null;
    return vault.accounts?.[vault.activeUserId] || null;
  }

  async function login({ usernameOrEmail, password, rememberMe } = {}) {
    await init();

    const response = await sendPinnedRequest("/api/auth/desktop/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: {
        usernameOrEmail,
        password,
        rememberMe: Boolean(rememberMe),
      },
    });

    if (!response.ok || !response.data?.success) {
      if (response.data?.requiresEmailVerification) {
        return stripSensitiveFields(response.data);
      }
      const message =
        typeof response.data?.message === "string" && response.data.message.trim()
          ? response.data.message
          : "Authentication failed.";
      const err = new Error(message);
      err.status = response.status;
      throw err;
    }

    const { user, sessionToken, session } = response.data;
    if (!user?.id || !sessionToken) {
      throw new Error("Invalid desktop authentication response from server.");
    }

    const cleanUserId = String(user.id);
    const existingCount = Object.keys(vault.accounts || {}).length;
    if (!vault.accounts[cleanUserId] && existingCount >= MAX_LINKED_ACCOUNTS) {
      await sendPinnedRequest("/api/auth/logout", {
        method: "POST",
        bearerToken: sessionToken,
      }).catch(() => null);
      throw new Error(
        `Maximum of ${MAX_LINKED_ACCOUNTS} linked accounts reached. Remove an existing account before adding another.`
      );
    }

    vault.accounts[cleanUserId] = {
      sessionToken,
      user,
      session: session || null,
      addedAt: Date.now(),
    };
    vault.activeUserId = cleanUserId;
    await saveVault();

    return {
      success: true,
      message: "Desktop login successful",
      user,
      session: session || null,
      persistentStorageAvailable,
    };
  }

  async function me() {
    await init();
    const active = getActiveEntry();
    if (!active?.sessionToken || !vault.activeUserId) {
      return {
        success: false,
        user: null,
        persistentStorageAvailable,
      };
    }

    const res = await sendPinnedRequest("/api/auth/me", {
      method: "GET",
      bearerToken: active.sessionToken,
    });

    if (!res.ok || !res.data?.success || !res.data?.user) {
      if (res.status === 401) {
        delete vault.accounts[vault.activeUserId];
        vault.activeUserId = null;
        await saveVault();
      }
      return {
        success: false,
        user: null,
        persistentStorageAvailable,
      };
    }

    vault.accounts[vault.activeUserId].user = res.data.user;
    if (res.data.session) {
      vault.accounts[vault.activeUserId].session = res.data.session;
    }
    await saveVault();

    return {
      success: true,
      user: res.data.user,
      session: res.data.session || null,
      persistentStorageAvailable,
    };
  }

  const DEFAULT_LOGOUT_TIMEOUT_MS = 15000;
  const logoutTimeoutMs =
    Number.isInteger(options.logoutTimeoutMs) && options.logoutTimeoutMs > 0
      ? options.logoutTimeoutMs
      : DEFAULT_LOGOUT_TIMEOUT_MS;
  let logoutInFlight = null;

  async function performLogout({ endpoint, isAll = false }) {
    if (logoutInFlight) {
      return logoutInFlight;
    }

    const promise = (async () => {
      await init();
      const activeId = vault.activeUserId;
      const active = getActiveEntry();

      if (active?.sessionToken) {
        const controller = new AbortController();
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, logoutTimeoutMs);

        let response;
        try {
          response = await sendPinnedRequest(endpoint, {
            method: "POST",
            bearerToken: active.sessionToken,
            signal: controller.signal,
          });
        } catch (err) {
          if (timedOut || err?.name === "AbortError") {
            return {
              success: false,
              code: "LOGOUT_TIMEOUT",
              status: 504,
              retryable: true,
              message: "Sign-out request timed out. Please try again.",
            };
          }
          return {
            success: false,
            code: "NETWORK_ERROR",
            status: 503,
            retryable: true,
            message: "Unable to reach the server to sign out. Please check your connection and try again.",
          };
        } finally {
          clearTimeout(timer);
        }

        // Treat 401 as already invalidated server-side; fail closed on all other non-ok statuses.
        if (!response.ok && response.status !== 401) {
          return {
            success: false,
            code: "LOGOUT_FAILED",
            status: Number(response.status || 500),
            retryable: response.status >= 500 || response.status === 429,
            message: isAll
              ? "Could not sign out of all devices right now. Please try again."
              : "Could not sign out right now. Please try again.",
          };
        }
      }

      if (activeId && vault.accounts?.[activeId]) {
        delete vault.accounts[activeId];
      }
      vault.activeUserId = null;

      try {
        await saveVault();
      } catch {
        return {
          success: false,
          code: "VAULT_CLEANUP_FAILED",
          status: 500,
          remoteRevoked: Boolean(active?.sessionToken),
          retryable: false,
          message: active?.sessionToken
            ? "Your session was ended on the server, but local credentials could not be cleared."
            : "Could not clear saved desktop credentials. Please try again.",
        };
      }

      return { success: true };
    })();

    logoutInFlight = promise;
    try {
      return await promise;
    } finally {
      if (logoutInFlight === promise) {
        logoutInFlight = null;
      }
    }
  }

  async function logout() {
    return performLogout({ endpoint: "/api/auth/logout", isAll: false });
  }

  async function logoutAll() {
    return performLogout({ endpoint: "/api/auth/logout-all", isAll: true });
  }

  async function listAccounts() {
    await init();
    const accounts = Object.values(vault.accounts || {}).map((entry) => ({
      ...entry.user,
      isActiveSession: Boolean(vault.activeUserId && entry.user?.id === vault.activeUserId),
      expiresAt: entry.session?.expiresAt || null,
      addedAt: entry.addedAt || null,
    }));

    return {
      success: true,
      accounts,
      persistentStorageAvailable,
    };
  }

  async function switchAccount(targetUserId) {
    await init();
    const cleanTargetId = targetUserId ? String(targetUserId) : "";
    const targetEntry = cleanTargetId ? vault.accounts?.[cleanTargetId] : null;
    if (!targetEntry?.sessionToken) {
      return {
        success: false,
        requireLogin: true,
      };
    }

    const res = await sendPinnedRequest("/api/auth/me", {
      method: "GET",
      bearerToken: targetEntry.sessionToken,
    });

    if (!res.ok || !res.data?.success || !res.data?.user) {
      delete vault.accounts[cleanTargetId];
      if (vault.activeUserId === cleanTargetId) {
        vault.activeUserId = null;
      }
      await saveVault();
      return {
        success: false,
        requireLogin: true,
      };
    }

    vault.activeUserId = cleanTargetId;
    vault.accounts[cleanTargetId].user = res.data.user;
    if (res.data.session) {
      vault.accounts[cleanTargetId].session = res.data.session;
    }
    await saveVault();

    return {
      success: true,
      user: res.data.user,
      session: res.data.session || null,
      persistentStorageAvailable,
    };
  }

  async function removeAccount(targetUserId) {
    await init();
    const cleanTargetId = targetUserId ? String(targetUserId) : "";
    const entry = cleanTargetId ? vault.accounts?.[cleanTargetId] : null;

    if (entry?.sessionToken) {
      await sendPinnedRequest("/api/auth/logout", {
        method: "POST",
        bearerToken: entry.sessionToken,
      }).catch(() => null);
    }

    if (cleanTargetId && vault.accounts?.[cleanTargetId]) {
      delete vault.accounts[cleanTargetId];
    }
    if (vault.activeUserId === cleanTargetId) {
      vault.activeUserId = null;
    }
    await saveVault();

    return { success: true };
  }

  async function clearActiveSession() {
    await init();
    if (vault.activeUserId && vault.accounts?.[vault.activeUserId]) {
      delete vault.accounts[vault.activeUserId];
    }
    vault.activeUserId = null;
    await saveVault();
    return { success: true };
  }

  async function apiRequest(
    { path: reqPath, method = "GET", headers = {}, body, requestId } = {},
    { senderId = null } = {}
  ) {
    const requestKey = makeRequestKey(senderId, requestId);
    let controller = null;

    if (requestKey) {
      if (inFlightRequests.has(requestKey)) {
        return {
          ok: false,
          status: 409,
          data: {
            success: false,
            code: "DUPLICATE_REQUEST_ID",
            message: "A request with this identifier is already in progress.",
          },
        };
      }
      controller = new AbortController();
      inFlightRequests.set(requestKey, { controller, senderKey: String(senderId) });
    }

    try {
      await init();
      if (controller?.signal?.aborted) {
        return {
          ok: false,
          status: 499,
          aborted: true,
          data: {
            success: false,
            code: "AI_REQUEST_ABORTED",
            message: "Request cancelled.",
          },
        };
      }

      const active = getActiveEntry();
      const headersToSend = { ...sanitizeIncomingHeaders(headers) };
      if (vault.activeUserId && !headersToSend["x-account-id"]) {
        headersToSend["x-account-id"] = vault.activeUserId;
      }

      const res = await sendPinnedRequest(reqPath, {
        method,
        headers: headersToSend,
        body,
        bearerToken: active?.sessionToken || null,
        signal: controller?.signal,
      });

      if (res.status === 401 && vault.activeUserId && !String(reqPath).startsWith("/api/auth/")) {
        delete vault.accounts[vault.activeUserId];
        vault.activeUserId = null;
        await saveVault();
      }

      return {
        ok: res.ok,
        status: res.status,
        data: stripSensitiveFields(res.data),
      };
    } catch (err) {
      if (controller?.signal?.aborted || err?.name === "AbortError") {
        return {
          ok: false,
          status: 499,
          aborted: true,
          data: {
            success: false,
            code: "AI_REQUEST_ABORTED",
            message: "Request cancelled.",
          },
        };
      }
      throw err;
    } finally {
      if (requestKey && controller) {
        const entry = inFlightRequests.get(requestKey);
        if (entry && entry.controller === controller) {
          inFlightRequests.delete(requestKey);
        }
      }
    }
  }

  function cancelApiRequest(requestId, { senderId = null } = {}) {
    const requestKey = makeRequestKey(senderId, requestId);
    if (!requestKey) return { cancelled: false };

    const entry = inFlightRequests.get(requestKey);
    if (!entry || entry.senderKey !== String(senderId)) {
      return { cancelled: false };
    }

    inFlightRequests.delete(requestKey);
    entry.controller.abort();
    return { cancelled: true };
  }

  function cancelAllForSender(senderId) {
    if (senderId === null || senderId === undefined) return { cancelledCount: 0 };
    const senderKey = String(senderId);
    let cancelledCount = 0;

    for (const [key, entry] of inFlightRequests.entries()) {
      if (entry.senderKey === senderKey) {
        inFlightRequests.delete(key);
        entry.controller.abort();
        cancelledCount += 1;
      }
    }

    return { cancelledCount };
  }

  return {
    init,
    login,
    me,
    logout,
    logoutAll,
    listAccounts,
    switchAccount,
    removeAccount,
    clearActiveSession,
    apiRequest,
    cancelApiRequest,
    cancelAllForSender,
    _getApiBaseUrl: () => apiBaseUrl,
    _isPersistentStorageAvailable: () => persistentStorageAvailable,
    _getInFlightCount: () => inFlightRequests.size,
  };
}

module.exports = {
  createAuthBroker,
  validateApiPath,
  normalizeApiBaseUrl,
  ALLOWED_HTTP_METHODS,
  MAX_LINKED_ACCOUNTS,
};

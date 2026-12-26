import { describe, it, expect, vi, afterEach } from "vitest";
import RequestService, {
  clearInMemoryAuthState,
  setActiveAccountId,
  setCsrfTokens,
  setOnUnauthorizedHandler,
} from "../requestService.js";

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

describe("RequestService HTTP Client Policy", () => {
  const originalGlobalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;

  afterEach(() => {
    globalThis.fetch = originalGlobalFetch;
    globalThis.window = originalWindow;
    clearInMemoryAuthState({ clearGroup: true });
    setOnUnauthorizedHandler(null);
  });

  it("invokes globalThis.fetch bound to globalThis (never Illegal invocation on Window)", async () => {
    globalThis.fetch = function strictWindowFetch() {
      if (this !== globalThis) {
        throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation");
      }
      return Promise.resolve(jsonResponse(200, { boundCorrectly: true }));
    };

    const client = new RequestService({ baseUrl: "https://api.example.test" });
    const data = await client.request("/auth/me", { method: "GET" });

    expect(data).toEqual({ boundCorrectly: true });
  });

  it("shows raw errors in development and sanitizes internal/5xx errors in production", async () => {
    const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const runtimeErrFetch = vi
        .fn()
        .mockRejectedValue(new TypeError("Network socket hang up internal details"));

      const prodNetworkClient = new RequestService({
        baseUrl: "https://api.example.test",
        fetchImpl: runtimeErrFetch,
        isDevelopment: false,
      });
      await expect(prodNetworkClient.request("/auth/login", { method: "POST" })).rejects.toThrow(
        "Unable to connect to the server. Please check your connection and try again."
      );

      const devNetworkClient = new RequestService({
        baseUrl: "https://api.example.test",
        fetchImpl: runtimeErrFetch,
        isDevelopment: true,
      });
      await expect(devNetworkClient.request("/auth/login", { method: "POST" })).rejects.toThrow(
        "Network socket hang up internal details"
      );

      const leaky500Fetch = vi
        .fn()
        .mockResolvedValue(jsonResponse(500, { message: 'relation "users" failed at pg_pool' }));

      const prodServerClient = new RequestService({
        baseUrl: "https://api.example.test",
        fetchImpl: leaky500Fetch,
        retries: 0,
        isDevelopment: false,
      });
      await expect(prodServerClient.request("/dashboard", { method: "GET" })).rejects.toMatchObject({
        status: 500,
        message: "Something went wrong on our end. Please try again.",
      });

      const devServerClient = new RequestService({
        baseUrl: "https://api.example.test",
        fetchImpl: leaky500Fetch,
        retries: 0,
        isDevelopment: true,
      });
      await expect(devServerClient.request("/dashboard", { method: "GET" })).rejects.toMatchObject({
        status: 500,
        message: 'relation "users" failed at pg_pool',
      });
    } finally {
      consoleErrSpy.mockRestore();
    }
  });

  it("retries safe GET requests on transient 5xx/network failures and succeeds", async () => {
    const consoleErrSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const fetchMock = vi
        .fn()
        .mockRejectedValueOnce(new TypeError("network down"))
        .mockResolvedValueOnce(jsonResponse(503, { message: "Internal pool failure" }))
        .mockResolvedValueOnce(jsonResponse(200, { ok: true }));

      const client = new RequestService({
        baseUrl: "https://api.example.test",
        fetchImpl: fetchMock,
        retryDelay: 0,
        timeoutMs: 1000,
      });

      const data = await client.request("/tasks", { method: "GET" });

      expect(data).toEqual({ ok: true });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    } finally {
      consoleErrSpy.mockRestore();
    }
  });

  it("retries HEAD and OPTIONS requests automatically on transient failures", async () => {
    for (const method of ["HEAD", "OPTIONS"]) {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(jsonResponse(502, { message: "Bad gateway" }))
        .mockResolvedValueOnce(jsonResponse(200, { method }));

      const client = new RequestService({
        baseUrl: "https://api.example.test",
        fetchImpl: fetchMock,
        retryDelay: 0,
      });

      const res = await client.request("/probe", { method });
      expect(res).toEqual({ method });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    }
  });

  it("does NOT automatically retry POST, PATCH, PUT, or DELETE by default", async () => {
    for (const method of ["POST", "PATCH", "PUT", "DELETE"]) {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(jsonResponse(503, { message: "Internal service down" }));

      const client = new RequestService({
        baseUrl: "https://api.example.test",
        fetchImpl: fetchMock,
        retryDelay: 0,
      });

      await expect(
        client.request("/items", { method, body: { name: "test" } }, { retries: 3 })
      ).rejects.toMatchObject({
        status: 503,
        message: "Something went wrong on our end. Please try again.",
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it("requires an Idempotency-Key contract for explicit unsafe method retries", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(503, { message: "Temporary outage" }))
      .mockResolvedValueOnce(jsonResponse(201, { created: true }));

    const client = new RequestService({
      baseUrl: "https://api.example.test",
      fetchImpl: fetchMock,
      retryDelay: 0,
    });

    await expect(
      client.request(
        "/orders",
        { method: "POST", body: { amount: 1 } },
        { allowUnsafeRetry: true, retries: 2 }
      )
    ).rejects.toThrow("Idempotency-Key");
    expect(fetchMock).toHaveBeenCalledTimes(0);

    const res = await client.request(
      "/orders",
      { method: "POST", body: { amount: 1 } },
      { allowUnsafeRetry: true, idempotencyKey: "idem-key-123", retries: 2 }
    );

    expect(res).toEqual({ created: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][1].headers["Idempotency-Key"]).toBe("idem-key-123");
    expect(fetchMock.mock.calls[1][1].headers["Idempotency-Key"]).toBe("idem-key-123");
  });

  it("does NOT retry ordinary 4xx responses or non-transient 501 responses", async () => {
    for (const status of [400, 401, 403, 404, 422, 429]) {
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse(status, { message: `Err ${status}` }));
      const client = new RequestService({
        baseUrl: "https://api.example.test",
        fetchImpl: fetchMock,
        retryDelay: 0,
      });

      await expect(client.request("/resource", { method: "GET" })).rejects.toMatchObject({
        status,
        message: `Err ${status}`,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }

    const fetch501 = vi.fn().mockResolvedValue(jsonResponse(501, { message: "Internal not implemented" }));
    const client501 = new RequestService({
      baseUrl: "https://api.example.test",
      fetchImpl: fetch501,
      retryDelay: 0,
    });
    await expect(client501.request("/resource", { method: "GET" })).rejects.toMatchObject({
      status: 501,
      message: "Something went wrong on our end. Please try again.",
    });
    expect(fetch501).toHaveBeenCalledTimes(1);
  });

  it("respects custom retry count limits on transient failures", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(500, { message: "Still failing" }));
    const client = new RequestService({
      baseUrl: "https://api.example.test",
      fetchImpl: fetchMock,
      retryDelay: 0,
    });

    await expect(
      client.request("/unstable", { method: "GET" }, { retries: 2, retryDelay: 0 })
    ).rejects.toMatchObject({
      status: 500,
      message: "Something went wrong on our end. Please try again.",
    });

    expect(fetchMock).toHaveBeenCalledTimes(3); // initial attempt + 2 retries
  });

  it("merges caller headers cleanly while preserving Content-Type, x-timezone, CSRF, and Authorization", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    const client = new RequestService({
      baseUrl: "https://api.example.test",
      fetchImpl: fetchMock,
    });

    await client.request("/auth/logout", {
      method: "POST",
      headers: {
        "X-CSRF-Token": "csrf-secret-token",
        Authorization: "Bearer opaque_token",
      },
      body: { scope: "current" },
    });

    const sentHeaders = fetchMock.mock.calls[0][1].headers;
    expect(sentHeaders["Content-Type"]).toBe("application/json");
    expect(typeof sentHeaders["x-timezone"]).toBe("string");
    expect(sentHeaders["x-timezone"].length).toBeGreaterThan(0);
    expect(sentHeaders["X-CSRF-Token"]).toBe("csrf-secret-token");
    expect(sentHeaders.Authorization).toBe("Bearer opaque_token");
  });

  it("supports case-insensitive header overrides and Headers instances", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    const client = new RequestService({
      baseUrl: "https://api.example.test",
      fetchImpl: fetchMock,
    });

    const customHeaders = new Headers({
      "content-type": "text/plain",
      "X-Timezone": "Asia/Kolkata",
      "X-CSRF-Token": "csrf-2",
    });

    await client.request("/plain", {
      method: "POST",
      headers: customHeaders,
      body: "hello",
    });

    const sentHeaders = fetchMock.mock.calls[0][1].headers;
    const contentTypeKeys = Object.keys(sentHeaders).filter((k) => k.toLowerCase() === "content-type");
    const tzKeys = Object.keys(sentHeaders).filter((k) => k.toLowerCase() === "x-timezone");
    expect(contentTypeKeys).toHaveLength(1);
    expect(sentHeaders[contentTypeKeys[0]]).toBe("text/plain");
    expect(tzKeys).toHaveLength(1);
    expect(sentHeaders[tzKeys[0]]).toBe("Asia/Kolkata");
    expect(sentHeaders["x-csrf-token"]).toBe("csrf-2");
    expect(fetchMock.mock.calls[0][1].body).toBe("hello");
  });

  it("aborts stalled requests when timeout expires", async () => {
    let observedSignal = null;
    const fetchMock = vi.fn((_url, init) => {
      observedSignal = init.signal;
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          reject(init.signal.reason || new DOMException("Aborted", "AbortError"));
        });
      });
    });

    const client = new RequestService({
      baseUrl: "https://api.example.test",
      fetchImpl: fetchMock,
      timeoutMs: 25,
    });

    await expect(client.request("/slow", { method: "GET" })).rejects.toMatchObject({
      name: "TimeoutError",
      isTimeout: true,
    });
    expect(observedSignal?.aborted).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("preserves caller-provided AbortSignal cancellation before and during flight", async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn((_url, init) => {
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () => {
          reject(new DOMException("Aborted by user", "AbortError"));
        });
      });
    });

    const client = new RequestService({
      baseUrl: "https://api.example.test",
      fetchImpl: fetchMock,
      timeoutMs: 5000,
    });

    const pending = client.request("/cancellable", {
      method: "GET",
      signal: controller.signal,
    });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Pre-aborted signal must not invoke fetch at all
    await expect(
      client.request("/cancellable", { method: "GET", signal: controller.signal })
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not force JSON Content-Type or stringify FormData bodies", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { uploaded: true }));
    const client = new RequestService({
      baseUrl: "https://api.example.test",
      fetchImpl: fetchMock,
    });

    const formData = new FormData();
    formData.append("title", "Focus Attachment");

    await client.request("/upload", {
      method: "POST",
      body: formData,
      headers: {
        "X-CSRF-Token": "csrf-upload",
      },
    });

    const sentInit = fetchMock.mock.calls[0][1];
    expect(sentInit.body).toBe(formData);
    expect(
      Object.keys(sentInit.headers).some((k) => k.toLowerCase() === "content-type")
    ).toBe(false);
    expect(sentInit.headers["X-CSRF-Token"]).toBe("csrf-upload");
    expect(typeof sentInit.headers["x-timezone"]).toBe("string");
  });

  it("injects in-memory CSRF and x-account-id headers cleanly without touching storage", async () => {
    setCsrfTokens({
      csrfToken: "mem-session-csrf",
      groupCsrfToken: "mem-group-csrf",
    });
    setActiveAccountId("user-123");

    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, { ok: true }));
    const client = new RequestService({
      baseUrl: "https://api.example.test",
      fetchImpl: fetchMock,
    });

    await client.request("/task", { method: "POST", body: { title: "Opaque" } });
    expect(fetchMock.mock.calls[0][1].headers["X-CSRF-Token"]).toBe("mem-session-csrf");
    expect(fetchMock.mock.calls[0][1].headers["x-account-id"]).toBe("user-123");

    await client.request("/auth/switch-account", {
      method: "POST",
      body: { targetUserId: "user-456" },
    });
    expect(fetchMock.mock.calls[1][1].headers["X-CSRF-Token"]).toBe("mem-group-csrf");
    expect(fetchMock.mock.calls[1][1].headers["x-account-id"]).toBeUndefined();
  });

  it("invokes unauthorized callback on 401 and 409 ACCOUNT_CONTEXT_MISMATCH", async () => {
    const onUnauthorized = vi.fn();
    setOnUnauthorizedHandler(onUnauthorized);

    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(409, { code: "ACCOUNT_CONTEXT_MISMATCH", message: "Changed" }));
    const client = new RequestService({
      baseUrl: "https://api.example.test",
      fetchImpl: fetchMock,
      retries: 0,
    });

    await expect(client.request("/task", { method: "GET" })).rejects.toMatchObject({ status: 409 });
    expect(onUnauthorized).toHaveBeenCalledWith(
      expect.objectContaining({ status: 409, code: "ACCOUNT_CONTEXT_MISMATCH" })
    );
  });

  it("delegates API requests through Electron IPC broker when window.electronAPI.apiRequest is present", async () => {
    const apiRequestMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      data: { success: true, items: [] },
    });
    globalThis.window = globalThis.window || {};
    globalThis.window.electronAPI = { apiRequest: apiRequestMock };
    setCsrfTokens({ csrfToken: "browser-only-csrf" });
    setActiveAccountId("elec-user-1");

    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy;

    const client = new RequestService({ baseUrl: "https://api.example.test" });
    const res = await client.request("/task", { method: "POST", body: { title: "Desktop task" } });

    expect(res).toEqual({ success: true, items: [] });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(apiRequestMock).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "/api/task",
        method: "POST",
        body: { title: "Desktop task" },
      })
    );
    // CSRF header stripped before Electron IPC broker
    expect(apiRequestMock.mock.calls[0][0].headers["X-CSRF-Token"]).toBeUndefined();
  });

  it("propagates AbortSignal cancellation once via Electron IPC cancelApiRequest during in-flight request", async () => {
    const cancelMock = vi.fn().mockResolvedValue({ cancelled: true });
    let capturedRequestId;
    let rejectBroker;

    const apiRequestMock = vi.fn((payload) => {
      capturedRequestId = payload.requestId;
      return new Promise((_resolve, reject) => {
        rejectBroker = reject;
      });
    });

    globalThis.window = globalThis.window || {};
    globalThis.window.electronAPI = {
      apiRequest: apiRequestMock,
      cancelApiRequest: cancelMock,
    };

    const controller = new AbortController();
    const client = new RequestService({
      baseUrl: "https://api.example.test",
      timeoutMs: 5000,
    });

    const pending = client.request(
      "/ai/ask",
      { method: "POST", body: { question: "Hello" }, signal: controller.signal },
      { retries: 0 }
    );

    expect(typeof capturedRequestId).toBe("string");
    expect(capturedRequestId.length).toBeGreaterThan(0);

    controller.abort();
    controller.abort();
    rejectBroker(new DOMException("Aborted", "AbortError"));

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(cancelMock).toHaveBeenCalledWith(capturedRequestId);
  });

  it("aborts main-process net.fetch and cleans up tracking once when timeoutMs expires in Electron broker mode", async () => {
    const { createRequire } = await import("module");
    const req = createRequire(import.meta.url);
    const { createAuthBroker } = req("../../electron/authBroker.cjs");
    const os = await import("os");
    const fs = await import("fs");
    const path = await import("path");

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "focus-timeout-ipc-"));
    const { Buffer } = await import("buffer");
    let observedSignal = null;
    const netFetch = vi.fn((_url, init) => {
      observedSignal = init.signal;
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener(
          "abort",
          () => {
            const err = new Error("Aborted");
            err.name = "AbortError";
            reject(err);
          },
          { once: true }
        );
      });
    });

    const broker = createAuthBroker({
      safeStorage: {
        isAsyncEncryptionAvailable: async () => false,
        isEncryptionAvailable: () => false,
        getSelectedStorageBackend: () => "basic_text",
        encryptStringAsync: async (s) => Buffer.from(s),
        decryptStringAsync: async (b) => ({ result: b.toString("utf8"), shouldReEncrypt: false }),
      },
      net: { fetch: netFetch },
      platform: "linux",
      userDataPath: tempDir,
      apiBaseUrl: "http://localhost:5000",
    });
    await broker.init();

    const cancelSpy = vi.fn((requestId) => broker.cancelApiRequest(requestId, { senderId: 7 }));
    const apiRequestSpy = vi.fn((payload) => broker.apiRequest(payload, { senderId: 7 }));

    globalThis.window = globalThis.window || {};
    globalThis.window.electronAPI = {
      apiRequest: apiRequestSpy,
      cancelApiRequest: cancelSpy,
    };

    try {
      const client = new RequestService({
        baseUrl: "https://api.example.test",
        timeoutMs: 25,
      });

      await expect(
        client.request("/ai/ask", { method: "POST", body: { question: "Slow" } }, { retries: 0 })
      ).rejects.toMatchObject({
        name: "TimeoutError",
        isTimeout: true,
      });

      const sentRequestId = apiRequestSpy.mock.calls[0][0].requestId;
      expect(typeof sentRequestId).toBe("string");
      expect(cancelSpy).toHaveBeenCalledTimes(1);
      expect(cancelSpy).toHaveBeenCalledWith(sentRequestId);
      expect(observedSignal?.aborted).toBe(true);
      expect(broker._getInFlightCount()).toBe(0);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

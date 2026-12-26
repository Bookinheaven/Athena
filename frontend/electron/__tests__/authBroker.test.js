/**
 * Electron Main-Process Auth Broker Unit Tests
 *
 * NOTE: These tests run against mocked Electron `safeStorage` and `net.fetch`
 * APIs in Vitest; they do not exercise a real OS SecretService / Keychain / DPAPI daemon.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Buffer } from "buffer";
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";

const require = createRequire(import.meta.url);
const { createAuthBroker, validateApiPath } = require("../authBroker.cjs");

function createMockSafeStorage({
  available = true,
  backend = "gnome_libsecret",
  shouldReEncrypt = false,
} = {}) {
  const encryptStringAsync = vi.fn(async (plain) =>
    Buffer.from(`enc:${Buffer.from(plain, "utf8").toString("base64")}`, "utf8")
  );
  const decryptStringAsync = vi.fn(async (buf) => {
    const str = Buffer.from(buf).toString("utf8");
    const rawB64 = str.startsWith("enc:") ? str.slice(4) : str;
    return {
      result: Buffer.from(rawB64, "base64").toString("utf8"),
      shouldReEncrypt,
    };
  });

  return {
    isAsyncEncryptionAvailable: vi.fn(async () => available),
    isEncryptionAvailable: vi.fn(() => available),
    getSelectedStorageBackend: vi.fn(() => backend),
    encryptStringAsync,
    decryptStringAsync,
  };
}

describe("Electron Main-Process Auth Broker (Mocked Electron APIs)", () => {
  let tempDir;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "focus-elec-test-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("rejects http:// base URLs in packaged builds and blocks path traversal / arbitrary URLs", () => {
    expect(() =>
      createAuthBroker({
        safeStorage: createMockSafeStorage(),
        net: { fetch: vi.fn() },
        isPackaged: true,
        apiBaseUrl: "http://localhost:5000",
        userDataPath: tempDir,
      })
    ).toThrow(/https:\/\//i);

    expect(validateApiPath("/api/task")).toBe(true);
    expect(validateApiPath("/api/auth/sessions/123?page=1")).toBe(true);
    expect(validateApiPath("/api/../admin/users")).toBe(false);
    expect(validateApiPath("https://evil.example/api/task")).toBe(false);
    expect(validateApiPath("/not-api/task")).toBe(false);
  });

  it("refuses disk persistence on Linux basic_text / unknown backends and falls back to memory-only vault", async () => {
    const netFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        sessionToken: "sid_linux_memory_only_token_12345",
        user: { id: "u-lin-1", username: "linuser", email: "lin@example.com", type: "user" },
        session: { id: "s-lin-1" },
      }),
    }));

    const broker = createAuthBroker({
      safeStorage: createMockSafeStorage({ available: true, backend: "basic_text" }),
      net: { fetch: netFetch },
      platform: "linux",
      userDataPath: tempDir,
      apiBaseUrl: "http://localhost:5000",
    });

    const initStatus = await broker.init();
    expect(initStatus.persistentStorageAvailable).toBe(false);

    const loginRes = await broker.login({
      usernameOrEmail: "lin@example.com",
      password: "Password1!",
    });
    expect(loginRes.success).toBe(true);
    expect(loginRes.persistentStorageAvailable).toBe(false);
    expect(loginRes.sessionToken).toBeUndefined();
    // Never write plaintext / basic_text secrets to disk
    expect(fs.existsSync(path.join(tempDir, "auth-vault.json"))).toBe(false);

    // Memory-only vault still injects Bearer on API calls during current app run
    netFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({ success: true, tasks: [] }),
    });
    const apiRes = await broker.apiRequest({ path: "/api/task", method: "GET" });
    expect(apiRes.ok).toBe(true);
    expect(netFetch.mock.calls[0][1].credentials).toBe("omit");
    expect(netFetch.mock.calls[1][1].credentials).toBe("omit");
    expect(netFetch.mock.calls[1][1].headers.Authorization).toBe(
      "Bearer sid_linux_memory_only_token_12345"
    );
  });

  it("persists encrypted vault with 0o600 permissions, handles shouldReEncrypt, enforces MAX_LINKED_ACCOUNTS=5, and strips secrets", async () => {
    const safeStorage = createMockSafeStorage({
      available: true,
      backend: "gnome_libsecret",
      shouldReEncrypt: true,
    });
    let seq = 0;
    const netFetch = vi.fn(async (url, init) => {
      if (url.endsWith("/api/auth/desktop/login")) {
        const body = JSON.parse(init.body);
        seq++;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            sessionToken: `sid_secret_token_${seq}`,
            user: {
              id: `user-${seq}`,
              username: body.usernameOrEmail,
              email: `${body.usernameOrEmail}@example.com`,
              type: "user",
            },
            session: { id: `sess-${seq}` },
          }),
        };
      }
      if (url.endsWith("/api/auth/me")) {
        const bearer = init.headers.Authorization.replace("Bearer ", "");
        const num = bearer.replace("sid_secret_token_", "");
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            user: { id: `user-${num}`, username: `u${num}`, email: `u${num}@example.com`, type: "user" },
            session: { id: `sess-${num}` },
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ success: true }) };
    });

    const broker = createAuthBroker({
      safeStorage,
      net: { fetch: netFetch },
      platform: "linux",
      isPackaged: true,
      userDataPath: tempDir,
      apiBaseUrl: "https://api.example.com",
    });

    // Link 5 distinct accounts cleanly
    for (let i = 1; i <= 5; i++) {
      const res = await broker.login({ usernameOrEmail: `u${i}`, password: "Password1!" });
      expect(res.success).toBe(true);
      expect(res.sessionToken).toBeUndefined();
    }

    // 6th account is rejected at vault cap 5
    await expect(
      broker.login({ usernameOrEmail: "u6", password: "Password1!" })
    ).rejects.toThrow(/Maximum of 5 linked accounts/i);

    const vaultPath = path.join(tempDir, "auth-vault.json");
    expect(fs.existsSync(vaultPath)).toBe(true);
    const stat = fs.statSync(vaultPath);
    expect(stat.mode & 0o777).toBe(0o600);
    const diskText = fs.readFileSync(vaultPath, "utf8");
    expect(diskText.includes("sid_secret_token_")).toBe(false);

    // listAccounts never returns session tokens to renderer
    const listed = await broker.listAccounts();
    expect(listed.accounts).toHaveLength(5);
    expect(listed.accounts.every((a) => !("sessionToken" in a))).toBe(true);

    // Reloading vault on restart uses decryptStringAsync and honors shouldReEncrypt: true
    const restartedBroker = createAuthBroker({
      safeStorage,
      net: { fetch: netFetch },
      platform: "linux",
      isPackaged: true,
      userDataPath: tempDir,
      apiBaseUrl: "https://api.example.com",
    });
    const meRes = await restartedBroker.me();
    expect(meRes.success).toBe(true);
    expect(meRes.user.id).toBe("user-5");
    expect(safeStorage.decryptStringAsync).toHaveBeenCalled();

    // Switching account uses user-1's vaulted token
    const switched = await restartedBroker.switchAccount("user-1");
    expect(switched.success).toBe(true);
    expect(switched.user.id).toBe("user-1");

    // Disallowed IPC API path is blocked before calling net.fetch
    const badPath = await restartedBroker.apiRequest({ path: "/api/../secret", method: "GET" });
    expect(badPath.ok).toBe(false);
    expect(badPath.status).toBe(400);
  });

  it("propagates renderer-scoped cancellation to in-flight net.fetch, blocks cross-sender cancels, handles duplicates, and cleans up on destroy", async () => {
    const signals = new Map();
    const netFetch = vi.fn((url, init) => {
      return new Promise((resolve, reject) => {
        signals.set(url, init.signal);
        const onAbort = () => {
          const err = new Error("Aborted");
          err.name = "AbortError";
          reject(err);
        };
        if (init.signal?.aborted) {
          onAbort();
          return;
        }
        init.signal?.addEventListener("abort", onAbort, { once: true });
        if (url.endsWith("/api/quick")) {
          resolve({
            ok: true,
            status: 200,
            json: async () => ({ success: true }),
          });
        }
      });
    });

    const broker = createAuthBroker({
      safeStorage: createMockSafeStorage(),
      net: { fetch: netFetch },
      platform: "linux",
      userDataPath: tempDir,
      apiBaseUrl: "http://localhost:5000",
    });
    await broker.init();

    // 1. Start in-flight request for sender 1
    const req1 = broker.apiRequest(
      { path: "/api/ai/ask", method: "POST", body: { question: "Hi" }, requestId: "req-1" },
      { senderId: 1 }
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(broker._getInFlightCount()).toBe(1);

    // 2. Duplicate active requestId for same sender fails safely without clobbering req-1
    const dupRes = await broker.apiRequest(
      { path: "/api/ai/ask", method: "POST", body: { question: "Dup" }, requestId: "req-1" },
      { senderId: 1 }
    );
    expect(dupRes.ok).toBe(false);
    expect(dupRes.status).toBe(409);
    expect(dupRes.data.code).toBe("DUPLICATE_REQUEST_ID");
    expect(broker._getInFlightCount()).toBe(1);

    // 3. Cross-sender cancel attempt MUST fail (sender 2 cannot cancel sender 1)
    expect(broker.cancelApiRequest("req-1", { senderId: 2 })).toEqual({ cancelled: false });
    expect(signals.get("http://localhost:5000/api/ai/ask")?.aborted).toBe(false);

    // 4. Invalid requestId or missing senderId safely ignored
    expect(broker.cancelApiRequest("../bad", { senderId: 1 })).toEqual({ cancelled: false });
    expect(broker.cancelApiRequest("req-1", { senderId: null })).toEqual({ cancelled: false });

    // 5. Owning sender cancels -> aborts actual main-process net.fetch signal
    expect(broker.cancelApiRequest("req-1", { senderId: 1 })).toEqual({ cancelled: true });
    expect(signals.get("http://localhost:5000/api/ai/ask")?.aborted).toBe(true);
    const cancelledRes = await req1;
    expect(cancelledRes.ok).toBe(false);
    expect(cancelledRes.aborted).toBe(true);
    expect(cancelledRes.status).toBe(499);
    expect(broker._getInFlightCount()).toBe(0);

    // 6. Duplicate/stale cancel after abort is a safe no-op
    expect(broker.cancelApiRequest("req-1", { senderId: 1 })).toEqual({ cancelled: false });

    // 7. Completion cleans up tracking
    const quickRes = await broker.apiRequest(
      { path: "/api/quick", method: "GET", requestId: "req-quick" },
      { senderId: 1 }
    );
    expect(quickRes.ok).toBe(true);
    expect(broker._getInFlightCount()).toBe(0);

    // 8. cancelAllForSender aborts only destroyed sender's requests
    const rA = broker.apiRequest(
      { path: "/api/sender-a", method: "GET", requestId: "ra" },
      { senderId: 10 }
    );
    const rB = broker.apiRequest(
      { path: "/api/sender-b", method: "GET", requestId: "rb" },
      { senderId: 20 }
    );
    await Promise.resolve();
    await Promise.resolve();
    expect(broker._getInFlightCount()).toBe(2);
    expect(broker.cancelAllForSender(10)).toEqual({ cancelledCount: 1 });
    expect(signals.get("http://localhost:5000/api/sender-a")?.aborted).toBe(true);
    expect(signals.get("http://localhost:5000/api/sender-b")?.aborted).toBe(false);
    expect((await rA).aborted).toBe(true);
    expect(broker._getInFlightCount()).toBe(1);

    expect(broker.cancelAllForSender(20)).toEqual({ cancelledCount: 1 });
    expect((await rB).aborted).toBe(true);
    expect(broker._getInFlightCount()).toBe(0);
  });

  async function seedLoggedInBroker({
    netFetch,
    safeStorage = createMockSafeStorage(),
    logoutTimeoutMs = 200,
  }) {
    netFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        sessionToken: "sid_secret_logout_token_999",
        user: { id: "u-log-1", username: "loguser", email: "log@example.com", type: "user" },
        session: { id: "s-log-1" },
      }),
    });
    const broker = createAuthBroker({
      safeStorage,
      net: { fetch: netFetch },
      platform: "linux",
      userDataPath: tempDir,
      apiBaseUrl: "http://localhost:5000",
      logoutTimeoutMs,
    });
    await broker.login({ usernameOrEmail: "log@example.com", password: "Password1!" });
    return { broker, safeStorage };
  }

  it("handles successful logout, logoutAll, and 401 already-invalid session with vault cleanup", async () => {
    // 1. Successful single-device logout
    const fetch1 = vi.fn();
    const { broker: b1 } = await seedLoggedInBroker({ netFetch: fetch1 });
    fetch1.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true }) });
    const out1 = await b1.logout();
    expect(out1).toEqual({ success: true });
    expect((await b1.listAccounts()).accounts).toHaveLength(0);

    // 2. Successful logoutAll
    const fetch2 = vi.fn();
    const { broker: b2 } = await seedLoggedInBroker({ netFetch: fetch2 });
    fetch2.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true }) });
    const out2 = await b2.logoutAll();
    expect(out2).toEqual({ success: true });
    expect(fetch2.mock.calls[1][0]).toContain("/api/auth/logout-all");
    expect((await b2.listAccounts()).accounts).toHaveLength(0);

    // 3. Server 401 -> remote session already invalid -> clean vault & return success
    const fetch3 = vi.fn();
    const { broker: b3 } = await seedLoggedInBroker({ netFetch: fetch3 });
    fetch3.mockResolvedValueOnce({ ok: false, status: 401, json: async () => ({ success: false }) });
    const out3 = await b3.logout();
    expect(out3).toEqual({ success: true });
    expect((await b3.listAccounts()).accounts).toHaveLength(0);
  });

  it("preserves vault credentials and returns safe structured errors on 500, 503, network failure, and timeout without leaking tokens", async () => {
    // 1. Server 500
    const f500 = vi.fn();
    const { broker: b500 } = await seedLoggedInBroker({ netFetch: f500 });
    f500.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({ success: false }) });
    const r500 = await b500.logout();
    expect(r500.success).toBe(false);
    expect(r500.code).toBe("LOGOUT_FAILED");
    expect(r500.status).toBe(500);
    expect(r500.retryable).toBe(true);
    expect(JSON.stringify(r500)).not.toContain("sid_secret_logout_token_999");
    expect((await b500.listAccounts()).accounts).toHaveLength(1);

    // 2. Server 503 on logoutAll
    const f503 = vi.fn();
    const { broker: b503 } = await seedLoggedInBroker({ netFetch: f503 });
    f503.mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ success: false }) });
    const r503 = await b503.logoutAll();
    expect(r503.success).toBe(false);
    expect(r503.code).toBe("LOGOUT_FAILED");
    expect(r503.status).toBe(503);
    expect(r503.retryable).toBe(true);
    expect(JSON.stringify(r503)).not.toContain("sid_secret_logout_token_999");
    expect((await b503.listAccounts()).accounts).toHaveLength(1);

    // 3. Network failure
    const fNet = vi.fn();
    const { broker: bNet } = await seedLoggedInBroker({ netFetch: fNet });
    fNet.mockRejectedValueOnce(new Error("ECONNREFUSED sid_secret_logout_token_999"));
    const rNet = await bNet.logout();
    expect(rNet.success).toBe(false);
    expect(rNet.code).toBe("NETWORK_ERROR");
    expect(rNet.status).toBe(503);
    expect(rNet.retryable).toBe(true);
    expect(JSON.stringify(rNet)).not.toContain("sid_secret_logout_token_999");
    expect((await bNet.listAccounts()).accounts).toHaveLength(1);

    // 4. Timeout
    const fTo = vi.fn();
    const { broker: bTo } = await seedLoggedInBroker({ netFetch: fTo, logoutTimeoutMs: 40 });
    fTo.mockImplementationOnce((_url, init) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener("abort", () => {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
      }, { once: true });
    }));
    const rTo = await bTo.logout();
    expect(rTo.success).toBe(false);
    expect(rTo.code).toBe("LOGOUT_TIMEOUT");
    expect(rTo.status).toBe(504);
    expect(rTo.retryable).toBe(true);
    expect((await bTo.listAccounts()).accounts).toHaveLength(1);
  });

  it("reports vault cleanup failures explicitly and deduplicates concurrent logout requests", async () => {
    // 1. Vault write failure after successful remote revocation
    const safeStorage = createMockSafeStorage();
    const fVault = vi.fn();
    const { broker: bVault } = await seedLoggedInBroker({ netFetch: fVault, safeStorage });
    fVault.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true }) });
    safeStorage.encryptStringAsync.mockRejectedValueOnce(new Error("Keychain locked sid_secret_logout_token_999"));
    const rVault = await bVault.logout();
    expect(rVault.success).toBe(false);
    expect(rVault.code).toBe("VAULT_CLEANUP_FAILED");
    expect(rVault.remoteRevoked).toBe(true);
    expect(JSON.stringify(rVault)).not.toContain("sid_secret_logout_token_999");

    // 2. Concurrent duplicate logout calls share one remote request
    let resolveLogout;
    const fDup = vi.fn();
    const { broker: bDup } = await seedLoggedInBroker({ netFetch: fDup });
    fDup.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLogout = () =>
            resolve({ ok: true, status: 200, json: async () => ({ success: true }) });
        })
    );
    const p1 = bDup.logout();
    const p2 = bDup.logout();
    await Promise.resolve();
    await Promise.resolve();
    resolveLogout();
    const [res1, res2] = await Promise.all([p1, p2]);
    expect(res1).toEqual({ success: true });
    expect(res2).toEqual({ success: true });
    // Call 0 = login, Call 1 = single logout
    expect(fDup).toHaveBeenCalledTimes(2);
  });
});

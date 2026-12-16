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
});

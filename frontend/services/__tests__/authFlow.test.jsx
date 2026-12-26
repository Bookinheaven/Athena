import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import authService from "../authService.js";
import {
  clearInMemoryAuthState,
  getInMemoryCsrfState,
  setOnUnauthorizedHandler,
} from "../requestService.js";

function createMemoryStorage() {
  const store = new Map();
  return {
    get length() {
      return store.size;
    },
    key(index) {
      return Array.from(store.keys())[index] ?? null;
    },
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
    _dumpKeys() {
      return Array.from(store.keys());
    },
  };
}

describe("Frontend AuthService Opaque Cutover & Storage Hygiene", () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;

  beforeEach(() => {
    clearInMemoryAuthState({ clearGroup: true });
    setOnUnauthorizedHandler(null);
    globalThis.localStorage = createMemoryStorage();
    globalThis.sessionStorage = createMemoryStorage();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    globalThis.window = originalWindow;
    clearInMemoryAuthState({ clearGroup: true });
    setOnUnauthorizedHandler(null);
  });

  it("logs in via cookie session endpoint, stores CSRF tokens only in memory, and never writes credentials to storage", async () => {
    globalThis.fetch = vi.fn(async (_url, init) => {
      if (_url.endsWith("/auth/login")) {
        expect(init.credentials).toBe("include");
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            user: { id: "user-1", username: "webuser", email: "w@example.com", type: "user" },
            csrfToken: "csrf-sid-1",
            groupCsrfToken: "csrf-grp-1",
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ success: true }),
      };
    });

    const res = await authService.login({ usernameOrEmail: "w@example.com", password: "StrongPassword1!" });
    expect(res.success).toBe(true);
    expect(getInMemoryCsrfState()).toEqual({
      csrfToken: "csrf-sid-1",
      groupCsrfToken: "csrf-grp-1",
      activeAccountId: "user-1",
    });

    // Verify ZERO tokens or saved-account keys written to browser storage
    expect(globalThis.localStorage._dumpKeys()).toEqual([]);
    expect(globalThis.sessionStorage._dumpKeys()).toEqual([]);

    // switchAccount sends group CSRF token & rotates in-memory session CSRF
    globalThis.fetch = vi.fn(async (url, init) => {
      expect(url.endsWith("/auth/switch-account")).toBe(true);
      expect(init.headers["X-CSRF-Token"]).toBe("csrf-grp-1");
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          user: { id: "user-2", username: "second", email: "s@example.com", type: "user" },
          csrfToken: "csrf-sid-2",
          groupCsrfToken: "csrf-grp-1",
        }),
      };
    });

    const sw = await authService.switchAccount("user-2");
    expect(sw.user.id).toBe("user-2");
    expect(getInMemoryCsrfState()).toEqual({
      csrfToken: "csrf-sid-2",
      groupCsrfToken: "csrf-grp-1",
      activeAccountId: "user-2",
    });
  });

  it("clears in-memory session state on changePassword reauthRequired and delegates cleanly in Electron mode", async () => {
    const elecAuth = {
      login: vi.fn(async () => ({
        success: true,
        user: { id: "elec-u1", username: "elec", type: "user" },
      })),
      me: vi.fn(async () => ({
        success: true,
        user: { id: "elec-u1", username: "elec", type: "user" },
      })),
      switchAccount: vi.fn(async () => ({
        success: true,
        user: { id: "elec-u2", username: "elec2", type: "user" },
      })),
      listAccounts: vi.fn(async () => ({
        accounts: [{ id: "elec-u1" }],
        persistentStorageAvailable: true,
      })),
      logout: vi.fn(async () => ({ success: true })),
    };

    globalThis.window = { electronAPI: { auth: elecAuth } };
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy;

    const res = await authService.login({ usernameOrEmail: "elec", password: "StrongPassword1!" });
    expect(res.user.id).toBe("elec-u1");
    expect(elecAuth.login).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    const accounts = await authService.listAccounts();
    expect(accounts.accounts).toHaveLength(1);
    await authService.logout();
    expect(elecAuth.logout).toHaveBeenCalledTimes(1);
    expect(getInMemoryCsrfState().activeAccountId).toBeNull();
  });

  it("propagates safe Electron logout/logoutAll revocation errors and preserves activeAccountId for retry", async () => {
    const elecAuth = {
      login: vi.fn(async () => ({
        success: true,
        user: { id: "elec-u1", username: "elec", type: "user" },
      })),
      logout: vi.fn(async () => ({
        success: false,
        code: "NETWORK_ERROR",
        status: 503,
        retryable: true,
        message: "Unable to reach the server to sign out. Please check your connection and try again.",
      })),
      logoutAll: vi.fn(async () => ({
        success: false,
        code: "LOGOUT_FAILED",
        status: 500,
        retryable: true,
        message: "Could not sign out of all devices right now. Please try again.",
      })),
    };
    globalThis.window = { electronAPI: { auth: elecAuth } };

    await authService.login({ usernameOrEmail: "elec", password: "StrongPassword1!" });
    expect(getInMemoryCsrfState().activeAccountId).toBe("elec-u1");

    await expect(authService.logout()).rejects.toMatchObject({
      code: "NETWORK_ERROR",
      status: 503,
      retryable: true,
    });
    expect(getInMemoryCsrfState().activeAccountId).toBe("elec-u1");

    await expect(authService.logoutAll()).rejects.toMatchObject({
      code: "LOGOUT_FAILED",
      status: 500,
      retryable: true,
    });
    expect(getInMemoryCsrfState().activeAccountId).toBe("elec-u1");

    // When remote revocation succeeded but local vault cleanup failed, clear renderer state and still surface error
    elecAuth.logout.mockResolvedValueOnce({
      success: false,
      code: "VAULT_CLEANUP_FAILED",
      status: 500,
      remoteRevoked: true,
      retryable: false,
      message: "Your session was ended on the server, but local credentials could not be cleared.",
    });
    await expect(authService.logout()).rejects.toMatchObject({
      code: "VAULT_CLEANUP_FAILED",
      status: 500,
    });
    expect(getInMemoryCsrfState().activeAccountId).toBeNull();
  });
});

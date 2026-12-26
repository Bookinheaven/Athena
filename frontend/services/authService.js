import RequestService, {
  clearInMemoryAuthState,
  setActiveAccountId,
  setCsrfTokens,
} from "./requestService";

function isElectronAuthAvailable() {
  return typeof window !== "undefined" && Boolean(window.electronAPI?.auth);
}

class AuthService extends RequestService {
  async register(userData) {
    return this.request("/auth/register", {
      method: "POST",
      body: userData,
    });
  }

  async resendCode(userData) {
    return this.request("/auth/resend-code", {
      method: "POST",
      body: userData,
    });
  }

  async verifyEmail(email, otp) {
    return this.request("/auth/verify-email", {
      method: "POST",
      body: { email, otp },
    });
  }

  async login(credentials) {
    const response = isElectronAuthAvailable()
      ? await window.electronAPI.auth.login(credentials)
      : await this.request("/auth/login", {
          method: "POST",
          body: credentials,
        });

    if (response?.success && response?.user?.id) {
      setActiveAccountId(response.user.id);
      if (!isElectronAuthAvailable()) {
        setCsrfTokens({
          csrfToken: response.csrfToken ?? null,
          groupCsrfToken: response.groupCsrfToken ?? null,
        });
      }
    } else if (response && !response.success && response.message) {
      const err = new Error(response.message);
      err.data = response;
      if (!response.userData) {
        throw err;
      }
    }

    return response;
  }

  async switchAccount(targetUserId) {
    const response = isElectronAuthAvailable()
      ? await window.electronAPI.auth.switchAccount(targetUserId)
      : await this.request("/auth/switch-account", {
          method: "POST",
          body: { targetUserId },
        });

    if (response?.success && response?.user?.id) {
      setActiveAccountId(response.user.id);
      if (!isElectronAuthAvailable()) {
        setCsrfTokens({
          csrfToken: response.csrfToken ?? null,
          groupCsrfToken: response.groupCsrfToken ?? null,
        });
      }
    }

    return response;
  }

  async listAccounts() {
    if (isElectronAuthAvailable()) {
      const res = await window.electronAPI.auth.listAccounts();
      return {
        accounts: Array.isArray(res?.accounts) ? res.accounts : [],
        persistentStorageAvailable: res?.persistentStorageAvailable !== false,
      };
    }

    const res = await this.request("/auth/accounts");
    if (res?.groupCsrfToken !== undefined) {
      setCsrfTokens({ groupCsrfToken: res.groupCsrfToken });
    }
    return {
      accounts: Array.isArray(res?.accounts) ? res.accounts : [],
      persistentStorageAvailable: true,
    };
  }

  async removeLinkedAccount(userId) {
    if (isElectronAuthAvailable()) {
      return window.electronAPI.auth.removeAccount(userId);
    }

    return this.request(`/auth/accounts/${encodeURIComponent(userId)}/remove`, {
      method: "POST",
    });
  }

  async requestPasswordReset(email) {
    return this.request("/auth/request-password-reset", {
      method: "POST",
      body: { email },
    });
  }

  async resetPassword(email, otp, newPassword) {
    return this.request("/auth/reset-password", {
      method: "POST",
      body: { email, otp, newPassword },
    });
  }

  async getCurrentSession() {
    const response = isElectronAuthAvailable()
      ? await window.electronAPI.auth.me()
      : await this.request("/auth/me");

    if (response?.success && response?.user?.id) {
      setActiveAccountId(response.user.id);
      if (!isElectronAuthAvailable()) {
        setCsrfTokens({
          csrfToken: response.csrfToken ?? null,
          groupCsrfToken: response.groupCsrfToken ?? null,
        });
      }
    }
    return response;
  }

  async getCurrentUser() {
    const response = await this.getCurrentSession();
    return response?.user || null;
  }

  async changePassword(currentPassword, newPassword) {
    const res = await this.request("/auth/change-password", {
      method: "POST",
      body: { currentPassword, newPassword },
    });
    if (res?.success && res?.reauthRequired) {
      clearInMemoryAuthState({ clearGroup: true });
      if (isElectronAuthAvailable()) {
        await window.electronAPI.auth.clearActiveSession?.().catch(() => null);
      }
    }
    return res;
  }

  async listDevices() {
    return this.request("/auth/sessions");
  }

  async revokeDevice(sessionId) {
    return this.request(`/auth/sessions/${encodeURIComponent(sessionId)}`, {
      method: "DELETE",
    });
  }

  async logoutAll() {
    let shouldClear = false;
    try {
      if (isElectronAuthAvailable()) {
        const res = await window.electronAPI.auth.logoutAll();
        if (res && res.success === false) {
          if (res.remoteRevoked) shouldClear = true;
          const err = new Error(
            res.message || "Could not sign out of all devices right now. Please try again."
          );
          err.status = Number(res.status || 500);
          err.code = res.code;
          err.retryable = Boolean(res.retryable);
          throw err;
        }
      } else {
        await this.request("/auth/logout-all", { method: "POST" });
      }
      shouldClear = true;
    } catch (err) {
      if (err?.status === 401) {
        shouldClear = true;
      }
      throw err;
    } finally {
      if (shouldClear) {
        clearInMemoryAuthState({ clearGroup: true });
      }
    }
  }

  async logout() {
    let shouldClear = false;
    try {
      if (isElectronAuthAvailable()) {
        const res = await window.electronAPI.auth.logout();
        if (res && res.success === false) {
          if (res.remoteRevoked) shouldClear = true;
          const err = new Error(
            res.message || "Could not sign out right now. Please try again."
          );
          err.status = Number(res.status || 500);
          err.code = res.code;
          err.retryable = Boolean(res.retryable);
          throw err;
        }
      } else {
        await this.request("/auth/logout", { method: "POST" });
      }
      shouldClear = true;
    } catch (err) {
      if (err?.status === 401) {
        shouldClear = true;
      }
      throw err;
    } finally {
      if (shouldClear) {
        clearInMemoryAuthState({ clearGroup: false });
      }
    }
  }
}

export default new AuthService();

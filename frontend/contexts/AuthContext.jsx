import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from "react";
import authService from "../services/authService";
import {
  clearInMemoryAuthState,
  setActiveAccountId,
  setOnUnauthorizedHandler,
} from "../services/requestService";
import { normalizeUser, clearUserTransientState } from "../services/userStateService";
import { useUIStore } from "@/stores/uiStore";
import { syncFocusSettingsCache } from "@/features/focus/hooks/useFocusSettings";
import { APP_EVENTS } from "@/config/events";

export const AUTH_BROADCAST_CHANNEL = "app-auth";

export const AuthContext = createContext();

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};

function purgeLegacyLocalStorageTokens() {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    localStorage.removeItem("app_saved_accounts");
    const keysToDelete = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith("app_token_")) {
        keysToDelete.push(k);
      }
    }
    keysToDelete.forEach((k) => localStorage.removeItem(k));
  } catch {
    // ignore storage access issues
  }
}

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState(false);
  const channelRef = useRef(null);
  const logoutInFlightRef = useRef(null);
  const userRef = useRef(null);
  userRef.current = user;

  const applyAuthenticatedUser = useCallback((rawUser) => {
    const normalized = normalizeUser(rawUser);
    userRef.current = normalized;
    setUser(normalized);
    setSessionExpiredNotice(false);
    setActiveAccountId(normalized?.id ?? null);
    if (normalized?.id && normalized?.settings?.session) {
      syncFocusSettingsCache(normalized.id, normalized.settings.session);
    }
    useUIStore.getState().initSidebarForUser(normalized?.id ?? null);
    return normalized;
  }, []);

  const clearClientSession = useCallback((clearGroup = false) => {
    clearUserTransientState();
    clearInMemoryAuthState({ clearGroup });
    userRef.current = null;
    setUser(null);
    useUIStore.getState().initSidebarForUser(null);
  }, []);

  const clearSessionExpiredNotice = useCallback(() => {
    setSessionExpiredNotice(false);
  }, []);

  const broadcastAuthEvent = useCallback((type, payload = {}) => {
    try {
      channelRef.current?.postMessage({ type, ...payload, ts: Date.now() });
    } catch {
      // ignore closed/unsupported channel errors
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const userData = await authService.getCurrentUser();
      if (!userData) {
        clearClientSession(false);
        return null;
      }
      return applyAuthenticatedUser(userData);
    } catch {
      clearClientSession(false);
      return null;
    }
  }, [applyAuthenticatedUser, clearClientSession]);

  useEffect(() => {
    purgeLegacyLocalStorageTokens();

    const checkAuth = async () => {
      try {
        const userData = await authService.getCurrentUser();
        if (userData) {
          applyAuthenticatedUser(userData);
        } else {
          clearClientSession(false);
        }
      } catch {
        clearClientSession(false);
      } finally {
        setLoading(false);
      }
    };
    checkAuth();
  }, [applyAuthenticatedUser, clearClientSession]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const handleFocusSettingsChanged = (event) => {
      const detail = event?.detail;
      if (!detail?.userId || !detail?.settings) return;
      setUser((prev) => {
        if (!prev?.id || String(prev.id) !== String(detail.userId)) return prev;
        return {
          ...prev,
          settings: {
            ...(prev.settings || {}),
            session: {
              ...(prev.settings?.session || {}),
              ...detail.settings,
            },
          },
        };
      });
    };
    window.addEventListener(APP_EVENTS.FOCUS_SETTINGS_CHANGED, handleFocusSettingsChanged);
    return () =>
      window.removeEventListener(
        APP_EVENTS.FOCUS_SETTINGS_CHANGED,
        handleFocusSettingsChanged
      );
  }, []);

  useEffect(() => {
    setOnUnauthorizedHandler(({ status, code }) => {
      if (status === 409 && code === "ACCOUNT_MISMATCH") {
        refreshUser();
      } else if (status === 401) {
        const hadActiveUser = Boolean(userRef.current?.id);
        const isVoluntaryLogout = Boolean(logoutInFlightRef.current);
        if (hadActiveUser && !isVoluntaryLogout) {
          setSessionExpiredNotice(true);
        }
        clearClientSession(false);
      }
    });

    return () => setOnUnauthorizedHandler(null);
  }, [clearClientSession, refreshUser]);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") {
      return undefined;
    }

    const channel = new BroadcastChannel(AUTH_BROADCAST_CHANNEL);
    channelRef.current = channel;

    channel.onmessage = (event) => {
      const msgType = event?.data?.type;
      if (msgType === "logout" || msgType === "logout-all" || msgType === "password-changed") {
        clearClientSession(msgType !== "logout");
      } else if (msgType === "login" || msgType === "switch-account") {
        refreshUser();
      }
    };

    return () => {
      channelRef.current = null;
      channel.close();
    };
  }, [clearClientSession, refreshUser]);

  const login = useCallback(async (credentials) => {
    clearUserTransientState();
    const res = await authService.login(credentials);
    if (!res?.success || !res?.user) {
      return res;
    }
    const normalized = applyAuthenticatedUser(res.user);
    broadcastAuthEvent("login", { userId: normalized?.id });
    return {
      ...res,
      user: normalized,
    };
  }, [applyAuthenticatedUser, broadcastAuthEvent]);

  const register = useCallback(async (userData) => {
    return await authService.register(userData);
  }, []);

  const verifyEmail = useCallback(async (email, otp) => {
    return await authService.verifyEmail(email, otp);
  }, []);

  const requestPasswordReset = useCallback(async (email) => {
    return await authService.requestPasswordReset(email);
  }, []);

  const resendOTPCode = useCallback(async (userData) => {
    return await authService.resendCode(userData);
  }, []);

  const resetPassword = useCallback(async (email, otp, newPassword) => {
    return await authService.resetPassword(email, otp, newPassword);
  }, []);

  const switchSession = useCallback(async (targetUserId) => {
    clearUserTransientState();
    const res = await authService.switchAccount(targetUserId);
    if (res?.success && res.user) {
      const normalized = applyAuthenticatedUser(res.user);
      broadcastAuthEvent("switch-account", { userId: normalized?.id });
      return {
        ...res,
        user: normalized,
      };
    }
    return res;
  }, [applyAuthenticatedUser, broadcastAuthEvent]);

  const logout = useCallback(async () => {
    if (logoutInFlightRef.current) {
      return logoutInFlightRef.current;
    }

    const promise = (async () => {
      try {
        await authService.logout();
        setSessionExpiredNotice(false);
        clearClientSession(false);
        broadcastAuthEvent("logout");
      } catch (err) {
        if (err?.status === 401) {
          setSessionExpiredNotice(false);
          clearClientSession(false);
          broadcastAuthEvent("logout");
          return;
        }
        throw err;
      } finally {
        if (logoutInFlightRef.current === promise) {
          logoutInFlightRef.current = null;
        }
      }
    })();

    logoutInFlightRef.current = promise;
    return promise;
  }, [clearClientSession, broadcastAuthEvent]);

  const logoutAll = useCallback(async () => {
    if (logoutInFlightRef.current) {
      return logoutInFlightRef.current;
    }

    const promise = (async () => {
      try {
        await authService.logoutAll();
        setSessionExpiredNotice(false);
        clearClientSession(true);
        broadcastAuthEvent("logout-all");
      } catch (err) {
        if (err?.status === 401) {
          setSessionExpiredNotice(false);
          clearClientSession(true);
          broadcastAuthEvent("logout-all");
          return;
        }
        throw err;
      } finally {
        if (logoutInFlightRef.current === promise) {
          logoutInFlightRef.current = null;
        }
      }
    })();

    logoutInFlightRef.current = promise;
    return promise;
  }, [clearClientSession, broadcastAuthEvent]);

  const notifyPasswordChanged = useCallback(() => {
    clearClientSession(true);
    broadcastAuthEvent("password-changed");
  }, [clearClientSession, broadcastAuthEvent]);

  const value = useMemo(
    () => ({
      user,
      setUser,
      loading,
      sessionExpiredNotice,
      clearSessionExpiredNotice,
      refreshUser,
      login,
      switchSession,
      register,
      resendOTPCode,
      verifyEmail,
      requestPasswordReset,
      resetPassword,
      logout,
      logoutAll,
      notifyPasswordChanged,
    }),
    [
      user,
      loading,
      sessionExpiredNotice,
      clearSessionExpiredNotice,
      refreshUser,
      login,
      switchSession,
      register,
      resendOTPCode,
      verifyEmail,
      requestPasswordReset,
      resetPassword,
      logout,
      logoutAll,
      notifyPasswordChanged,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

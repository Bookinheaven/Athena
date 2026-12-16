import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from "react";
import authService from "../services/authService";
import { useAuth } from "./AuthContext";

const MultiAccountContext = createContext();

export const useMultiAccount = () => {
  const context = useContext(MultiAccountContext);
  if (!context) {
    throw new Error("useMultiAccount must be used within a MultiAccountProvider");
  }
  return context;
};

export const MultiAccountProvider = ({ children }) => {
  const { user, loading, switchSession, refreshUser } = useAuth();
  const [savedAccounts, setSavedAccounts] = useState([]);
  const [switching, setSwitching] = useState(false);
  const [persistentStorageAvailable, setPersistentStorageAvailable] = useState(true);

  const userIdRef = useRef(user?.id ?? null);
  userIdRef.current = user?.id ?? null;

  const lastSyncedKeyRef = useRef(null);
  const inFlightRefreshRef = useRef(null);

  const refreshAccounts = useCallback(async ({ force = false } = {}) => {
    if (!force && inFlightRefreshRef.current) {
      return inFlightRefreshRef.current;
    }

    lastSyncedKeyRef.current = userIdRef.current ?? "__anon__";

    const promise = (async () => {
      try {
        const res = await authService.listAccounts();
        setSavedAccounts(Array.isArray(res?.accounts) ? res.accounts : []);
        setPersistentStorageAvailable(res?.persistentStorageAvailable !== false);
      } catch {
        setSavedAccounts([]);
      } finally {
        if (inFlightRefreshRef.current === promise) {
          inFlightRefreshRef.current = null;
        }
      }
    })();

    inFlightRefreshRef.current = promise;
    return promise;
  }, []);

  useEffect(() => {
    if (loading) return;
    const syncKey = user?.id ?? "__anon__";
    if (lastSyncedKeyRef.current === syncKey) return;
    refreshAccounts();
  }, [loading, user?.id, refreshAccounts]);

  const removeAccount = useCallback(
    async (userId) => {
      if (!userId) return;
      try {
        await authService.removeLinkedAccount(userId);
        setSavedAccounts((prev) => prev.filter((acc) => (acc.id || acc._id) !== userId));
        if (userIdRef.current && userIdRef.current === userId) {
          await refreshUser();
        }
      } catch (err) {
        console.error("Failed to remove linked account", err);
      }
    },
    [refreshUser]
  );

  const switchAccount = useCallback(
    async (targetAccount) => {
      const targetId = targetAccount?.id || targetAccount?._id;
      const currentId = userIdRef.current;
      if (!targetId || targetId === currentId) return { success: true };

      setSwitching(true);
      try {
        const res = await switchSession(targetId);
        if (!res?.success) {
          await refreshAccounts({ force: true });
          return {
            success: false,
            requireLogin: true,
            email: targetAccount.email || targetAccount.username,
          };
        }
        userIdRef.current = res.user?.id ?? targetId;
        await refreshAccounts({ force: true });
        return res;
      } catch {
        await refreshAccounts({ force: true });
        return {
          success: false,
          requireLogin: true,
          email: targetAccount.email || targetAccount.username,
        };
      } finally {
        setSwitching(false);
      }
    },
    [switchSession, refreshAccounts]
  );

  const value = useMemo(
    () => ({
      savedAccounts,
      persistentStorageAvailable,
      refreshAccounts,
      removeAccount,
      switchAccount,
      switching,
    }),
    [
      savedAccounts,
      persistentStorageAvailable,
      refreshAccounts,
      removeAccount,
      switchAccount,
      switching,
    ]
  );

  return <MultiAccountContext.Provider value={value}>{children}</MultiAccountContext.Provider>;
};

export default MultiAccountContext;

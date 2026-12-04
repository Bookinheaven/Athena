import { createContext, useContext, useState, useEffect, useCallback } from "react";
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
  const { user, switchSession, refreshUser } = useAuth();
  const [savedAccounts, setSavedAccounts] = useState([]);
  const [switching, setSwitching] = useState(false);
  const [persistentStorageAvailable, setPersistentStorageAvailable] = useState(true);

  const refreshAccounts = useCallback(async () => {
    try {
      const res = await authService.listAccounts();
      setSavedAccounts(Array.isArray(res?.accounts) ? res.accounts : []);
      setPersistentStorageAvailable(res?.persistentStorageAvailable !== false);
    } catch {
      setSavedAccounts([]);
    }
  }, []);

  useEffect(() => {
    refreshAccounts();
  }, [user?.id, refreshAccounts]);

  const removeAccount = async (userId) => {
    if (!userId) return;
    try {
      await authService.removeLinkedAccount(userId);
      setSavedAccounts((prev) => prev.filter((acc) => (acc.id || acc._id) !== userId));
      if (user?.id && user.id === userId) {
        await refreshUser();
      }
    } catch (err) {
      console.error("Failed to remove linked account", err);
    }
  };

  const switchAccount = async (targetAccount) => {
    const targetId = targetAccount?.id || targetAccount?._id;
    const currentId = user?.id;
    if (!targetId || targetId === currentId) return { success: true };

    setSwitching(true);
    try {
      const res = await switchSession(targetId);
      if (!res?.success) {
        await refreshAccounts();
        return {
          success: false,
          requireLogin: true,
          email: targetAccount.email || targetAccount.username,
        };
      }
      await refreshAccounts();
      return res;
    } catch {
      await refreshAccounts();
      return {
        success: false,
        requireLogin: true,
        email: targetAccount.email || targetAccount.username,
      };
    } finally {
      setSwitching(false);
    }
  };

  const value = {
    savedAccounts,
    persistentStorageAvailable,
    refreshAccounts,
    removeAccount,
    switchAccount,
    switching,
  };

  return <MultiAccountContext.Provider value={value}>{children}</MultiAccountContext.Provider>;
};

export default MultiAccountContext;

import { useCallback, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@contexts/AuthContext";
import { APP_CONFIG } from "@/config/branding";

export function useSignOut({ onSuccess } = {}) {
  const navigate = useNavigate();
  const { logout, logoutAll } = useAuth();
  const [mode, setMode] = useState(null); // null | 'single' | 'all'
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState("");
  const inFlightRef = useRef(false);

  const openSignOut = useCallback((nextMode = "single") => {
    if (inFlightRef.current) return;
    setError("");
    setMode(nextMode === "all" ? "all" : "single");
  }, []);

  const closeSignOut = useCallback(() => {
    if (inFlightRef.current) return;
    setError("");
    setMode(null);
  }, []);

  const confirmSignOut = useCallback(async () => {
    if (inFlightRef.current || !mode) return;
    inFlightRef.current = true;
    setIsLoading(true);
    setError("");

    const activeMode = mode;
    try {
      if (activeMode === "all") {
        await logoutAll();
      } else {
        await logout();
      }
      setMode(null);
      if (typeof onSuccess === "function") {
        onSuccess(activeMode);
      }
      navigate("/login", { replace: true });
    } catch {
      setError(
        activeMode === "all"
          ? "Could not sign out of all devices. Please try again."
          : "Could not sign out right now. Please try again."
      );
    } finally {
      inFlightRef.current = false;
      setIsLoading(false);
    }
  }, [mode, logout, logoutAll, navigate, onSuccess]);

  const modalProps = {
    isOpen: mode !== null,
    title:
      mode === "all"
        ? "Sign out of all devices"
        : `Sign out of ${APP_CONFIG.shortName}`,
    message:
      mode === "all"
        ? "This will end your active session on every signed-in browser and desktop client."
        : "Are you sure you want to sign out? Any unsaved focus session progress might be lost.",
    confirmLabel: mode === "all" ? "Sign out of all devices" : "Sign out",
    isLoading,
    error,
    onConfirm: confirmSignOut,
    onCancel: closeSignOut,
    type: "danger",
  };

  return {
    mode,
    isLoading,
    error,
    openSignOut,
    closeSignOut,
    confirmSignOut,
    modalProps,
  };
}

export default useSignOut;

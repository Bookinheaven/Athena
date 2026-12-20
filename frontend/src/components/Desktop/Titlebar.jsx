import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "@contexts/AuthContext";
import { APP_CONFIG } from "@/config/branding";
import { WindowControls, useElectronWindowState } from "./WindowControls";

const AUTH_PATHS = new Set([
  "/login",
  "/register",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
  "/",
]);

/**
 * Electron window bar shown ONLY on auth/unauthenticated routes.
 * On authenticated routes, window controls and drag region live directly inside Topbar.
 */
const Titlebar = () => {
  const location = useLocation();
  const { user } = useAuth();
  const { isDesktop } = useElectronWindowState();

  const isAuthPage = AUTH_PATHS.has(location.pathname) || !user;
  const shouldShow = isDesktop && isAuthPage;

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.style.setProperty(
      "--titlebar-height",
      shouldShow ? "36px" : "0px"
    );
  }, [shouldShow]);

  if (!shouldShow) return null;

  return (
    <div
      className="relative w-full h-9 bg-background/95 border-b border-border/70 text-foreground flex items-center justify-between pl-3 select-none z-[9999] shrink-0 font-sans"
      style={{ WebkitAppRegion: "drag" }}
    >
      <div className="flex items-center gap-2 text-xs font-medium tracking-tight text-foreground/80">
        <div className="w-4.5 h-4.5 rounded-md bg-primary text-primary-foreground font-bold flex items-center justify-center text-[9px]">
          {APP_CONFIG.logoLetter}
        </div>
        <span>{APP_CONFIG.name}</span>
      </div>

      <WindowControls />
    </div>
  );
};

export default Titlebar;

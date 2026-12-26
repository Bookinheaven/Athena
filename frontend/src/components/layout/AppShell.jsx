import React from "react";
import { createPortal } from "react-dom";
import { Outlet, useLocation } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { Topbar } from "./Topbar";
import { MobileNav } from "./MobileNav";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useFullscreenElement } from "@/hooks/useFullscreenElement";
import { useUIStore } from "@/stores/uiStore";
import { useAuth } from "@contexts/AuthContext";
import { AskAthenaSheet } from "@/features/ai";

import { Toaster } from "react-hot-toast";

function useIsDesktopLayout() {
  const [isDesktop, setIsDesktop] = React.useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return false;
    }
    return window.matchMedia("(min-width: 1024px)").matches;
  });

  React.useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return undefined;
    }
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = (event) => setIsDesktop(event.matches);
    setIsDesktop(mq.matches);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, []);

  return isDesktop;
}

export const AppShell = ({ children }) => {
  const location = useLocation();
  const mainRef = React.useRef(null);
  const fullscreenEl = useFullscreenElement();
  const { user } = useAuth();
  const userId = user?.id;
  const isDesktop = useIsDesktopLayout();
  const askAthenaOpen = useUIStore((state) => state.askAthenaOpen);
  const setAskAthenaOpen = useUIStore((state) => state.setAskAthenaOpen);
  const askAthenaPinned = useUIStore((state) => state.askAthenaPinned);
  const toggleAskAthenaPinned = useUIStore((state) => state.toggleAskAthenaPinned);
  const initAskAthenaPinnedForUser = useUIStore((state) => state.initAskAthenaPinnedForUser);

  React.useEffect(() => {
    if (userId) {
      initAskAthenaPinnedForUser(userId);
    }
  }, [userId, initAskAthenaPinnedForUser]);

  // Smoothly reset scroll on page change
  React.useEffect(() => {
    if (mainRef.current) {
      mainRef.current.scrollTop = 0;
    }
  }, [location.pathname]);

  const toasterNode = (
    <Toaster
      position="bottom-right"
      toastOptions={{
        duration: 4000,
        className: "border border-border bg-card text-card-foreground shadow-lg text-xs font-medium rounded-lg",
      }}
    />
  );

  return (
    <TooltipProvider delayDuration={150}>
      <div className="flex h-full w-full min-h-0 bg-background text-foreground overflow-hidden font-sans">
        {/* Global Toast Notifications (portaled inside active fullscreen container when needed) */}
        {fullscreenEl ? createPortal(toasterNode, fullscreenEl) : toasterNode}

        {/* Desktop / Tablet Sidebar (hidden on mobile) */}
        <Sidebar className="hidden lg:flex" />

        {/* Mobile Drawer Navigation Sheet */}
        <MobileNav />

        {/* Main Area: Topbar + (Page Content | Optional Docked Ask Athena) */}
        <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
          <Topbar />
          <div className="flex-1 flex min-h-0 overflow-hidden">
            <main ref={mainRef} className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 min-h-0 scroll-smooth">
              <div
                key={location.pathname}
                className="animate-in fade-in-50 duration-200 min-h-full flex flex-col transition-all ease-out"
              >
                {children || <Outlet />}
              </div>
            </main>
            <AskAthenaSheet
              open={askAthenaOpen}
              onOpenChange={setAskAthenaOpen}
              pinned={askAthenaPinned}
              onTogglePin={() => toggleAskAthenaPinned(userId)}
              isDesktop={isDesktop}
            />
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
};

export default AppShell;

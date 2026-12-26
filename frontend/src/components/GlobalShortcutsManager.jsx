import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { useShortcuts } from "@/hooks/useShortcuts";
import CommandPalette from "@/components/CommandPalette";
import ShortcutsCheatSheet from "@/components/ShortcutsCheatSheet";
import AccountSwitcherModal from "@/components/AccountSwitcherModal";
import { ConfirmModal } from "@/components/ConfirmModal";
import { useSignOut } from "@/hooks/useSignOut";
import { useTheme } from "@contexts/ThemeContext";
import { useAuth } from "@contexts/AuthContext";

const AUTH_PATHS = new Set([
  "/login",
  "/register",
  "/verify-email",
  "/forgot-password",
  "/reset-password",
  "/",
]);

const SEQUENCE_ROUTES = {
  d: "/dashboard",
  t: "/dashboard",
  p: "/planner",
  f: "/focus-page",
  h: "/sessions",
  u: "/profile",
  s: "/settings",
};

const GlobalShortcutsManager = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { openSignOut, modalProps: signOutModalProps } = useSignOut();
  const [showPalette, setShowPalette] = useState(false);
  const [showCheatSheet, setShowCheatSheet] = useState(false);
  const [showSwitcher, setShowSwitcher] = useState(false);
  const [pendingG, setPendingG] = useState(false);
  const { toggleTheme } = useTheme();

  const isAuthPage = AUTH_PATHS.has(location.pathname) || !user;

  const pendingGRef = useRef(false);
  pendingGRef.current = pendingG;
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;
  const toggleThemeRef = useRef(toggleTheme);
  toggleThemeRef.current = toggleTheme;
  const modalStateRef = useRef({ showPalette, showCheatSheet, showSwitcher });
  modalStateRef.current = { showPalette, showCheatSheet, showSwitcher };

  // Reset sequential G key timeout after 1.5 seconds
  useEffect(() => {
    if (!pendingG) return undefined;
    const timer = setTimeout(() => {
      pendingGRef.current = false;
      setPendingG(false);
    }, 1500);
    return () => clearTimeout(timer);
  }, [pendingG]);

  // Clear pending G sequence when leaving authenticated workspace
  useEffect(() => {
    if (isAuthPage && pendingGRef.current) {
      pendingGRef.current = false;
      setPendingG(false);
    }
  }, [isAuthPage]);

  // Handle sequential G -> [key] navigation without re-attaching listener per state change
  useEffect(() => {
    if (isAuthPage) return undefined;

    const handleSeqKey = (e) => {
      const target = e.target;
      const tagName = target?.tagName;
      const isInput =
        tagName === "INPUT" ||
        tagName === "TEXTAREA" ||
        tagName === "SELECT" ||
        Boolean(target?.isContentEditable) ||
        Boolean(target?.closest?.(".ProseMirror"));
      if (isInput) return;

      const key = e.key?.toLowerCase();
      if (!key) return;

      if (!pendingGRef.current) {
        if (
          key === "g" &&
          !e.metaKey &&
          !e.ctrlKey &&
          !e.altKey &&
          !e.shiftKey
        ) {
          pendingGRef.current = true;
          setPendingG(true);
        }
        return;
      }

      // Protect browser/OS modifier shortcuts even if pressed mid-sequence
      if (e.metaKey || e.ctrlKey || e.altKey) {
        pendingGRef.current = false;
        setPendingG(false);
        return;
      }

      const route = SEQUENCE_ROUTES[key];
      if (route) {
        e.preventDefault();
        navigateRef.current(route);
      }

      pendingGRef.current = false;
      setPendingG(false);
    };

    window.addEventListener("keydown", handleSeqKey);
    return () => window.removeEventListener("keydown", handleSeqKey);
  }, [isAuthPage]);

  const handleToggleCommandPalette = useCallback(() => {
    setShowPalette((prev) => !prev);
    setShowCheatSheet(false);
  }, []);

  const handleToggleCheatSheet = useCallback(() => {
    setShowCheatSheet((prev) => !prev);
    setShowPalette(false);
  }, []);

  const handleEscape = useCallback(() => {
    const modals = modalStateRef.current;
    if (modals.showPalette) setShowPalette(false);
    if (modals.showCheatSheet) setShowCheatSheet(false);
    if (modals.showSwitcher) setShowSwitcher(false);
    if (pendingGRef.current) {
      pendingGRef.current = false;
      setPendingG(false);
    }
  }, []);

  const customShortcuts = useMemo(
    () => [
      {
        key: "s",
        alt: true,
        action: () => setShowSwitcher(true),
      },
      {
        key: "t",
        alt: true,
        action: () => {
          if (toggleThemeRef.current) toggleThemeRef.current();
        },
      },
    ],
    []
  );

  useShortcuts({
    disabled: isAuthPage,
    onToggleCommandPalette: handleToggleCommandPalette,
    onToggleCheatSheet: handleToggleCheatSheet,
    onEscape: handleEscape,
    customShortcuts,
  });

  const closePalette = useCallback(() => setShowPalette(false), []);
  const openSwitcher = useCallback(() => setShowSwitcher(true), []);
  const openCheatSheet = useCallback(() => setShowCheatSheet(true), []);
  const closeCheatSheet = useCallback(() => setShowCheatSheet(false), []);
  const closeSwitcher = useCallback(() => setShowSwitcher(false), []);
  const requestSignOut = useCallback(() => {
    setShowPalette(false);
    openSignOut("single");
  }, [openSignOut]);

  if (isAuthPage) return null;

  return (
    <>
      <CommandPalette
        isOpen={showPalette}
        onClose={closePalette}
        onOpenAccountSwitcher={openSwitcher}
        onOpenCheatSheet={openCheatSheet}
        onToggleTheme={toggleTheme}
        onRequestSignOut={requestSignOut}
      />
      <ConfirmModal {...signOutModalProps} />
      <ShortcutsCheatSheet
        isOpen={showCheatSheet}
        onClose={closeCheatSheet}
      />
      <AccountSwitcherModal
        isOpen={showSwitcher}
        onClose={closeSwitcher}
      />
      {pendingG && (
        <div className="fixed bottom-6 right-6 z-50 bg-white/95 dark:bg-[#131317]/95 backdrop-blur-xl text-neutral-900 dark:text-white text-xs font-mono px-4 py-2.5 rounded-xl border border-neutral-200/80 dark:border-white/10 shadow-[0_10px_30px_-5px_rgba(0,0,0,0.5)] flex items-center gap-3 animate-in fade-in slide-in-from-bottom-2 duration-200">
          <span className="relative flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75"></span>
            <span className="relative inline-flex rounded-full h-2 w-2 bg-blue-500"></span>
          </span>
          <div className="flex items-center gap-1.5 font-sans font-medium text-xs">
            <span className="text-neutral-500 dark:text-neutral-400">Jump mode:</span>
            <div className="flex items-center gap-1 font-mono">
              <kbd className="px-1.5 py-0.5 bg-neutral-100 dark:bg-white/[0.08] rounded text-blue-500 font-bold">G</kbd>
              <span className="text-neutral-400">then</span>
              <kbd className="px-1.5 py-0.5 bg-neutral-100 dark:bg-white/[0.08] rounded text-neutral-800 dark:text-neutral-200">D</kbd>
              <kbd className="px-1.5 py-0.5 bg-neutral-100 dark:bg-white/[0.08] rounded text-neutral-800 dark:text-neutral-200">A</kbd>
              <kbd className="px-1.5 py-0.5 bg-neutral-100 dark:bg-white/[0.08] rounded text-neutral-800 dark:text-neutral-200">P</kbd>
              <kbd className="px-1.5 py-0.5 bg-neutral-100 dark:bg-white/[0.08] rounded text-neutral-800 dark:text-neutral-200">S</kbd>
            </div>
          </div>
        </div>
      )}
    </>
  );
};

export default GlobalShortcutsManager;

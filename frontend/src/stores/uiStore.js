import { create } from "zustand";
import { getUserScopedKey } from "../../services/userStateService";

export const useUIStore = create((set, get) => ({
  activeUserId: null,
  sidebarCollapsed: false,
  mobileNavOpen: false,
  askAthenaOpen: false,
  askAthenaPinned: false,
  activeModal: null,

  initSidebarForUser: (userId) => {
    try {
      const key = getUserScopedKey("app_sidebar_collapsed", userId);
      const isCollapsed = localStorage.getItem(key) === "true";
      const pinKey = getUserScopedKey("app_ask_athena_pinned", userId);
      const isPinned = localStorage.getItem(pinKey) === "true";
      set({ activeUserId: userId, sidebarCollapsed: isCollapsed, askAthenaPinned: isPinned });
    } catch {
      set({ activeUserId: userId, sidebarCollapsed: false, askAthenaPinned: false });
    }
  },

  initAskAthenaPinnedForUser: (userId) => {
    try {
      const key = getUserScopedKey("app_ask_athena_pinned", userId);
      const isPinned = localStorage.getItem(key) === "true";
      set({ activeUserId: userId, askAthenaPinned: isPinned });
    } catch {
      set({ activeUserId: userId, askAthenaPinned: false });
    }
  },

  setSidebarCollapsed: (collapsed, userId) => {
    const targetUserId = userId || get().activeUserId;
    try {
      const key = getUserScopedKey("app_sidebar_collapsed", targetUserId);
      localStorage.setItem(key, String(collapsed));
    } catch {
      // ignore storage error
    }
    set({ sidebarCollapsed: collapsed });
  },

  toggleSidebarCollapsed: (userId) =>
    set((state) => {
      const next = !state.sidebarCollapsed;
      const targetUserId = userId || state.activeUserId;
      try {
        const key = getUserScopedKey("app_sidebar_collapsed", targetUserId);
        localStorage.setItem(key, String(next));
      } catch {
        // ignore storage error
      }
      return { sidebarCollapsed: next };
    }),

  setMobileNavOpen: (open) => set({ mobileNavOpen: open }),
  toggleMobileNav: () => set((state) => ({ mobileNavOpen: !state.mobileNavOpen })),
  setAskAthenaOpen: (open) => set({ askAthenaOpen: Boolean(open) }),
  toggleAskAthena: () => set((state) => ({ askAthenaOpen: !state.askAthenaOpen })),
  setAskAthenaPinned: (pinned, userId) => {
    const next = Boolean(pinned);
    const targetUserId = userId || get().activeUserId;
    try {
      const key = getUserScopedKey("app_ask_athena_pinned", targetUserId);
      localStorage.setItem(key, String(next));
    } catch {
      // ignore storage error
    }
    set({ askAthenaPinned: next });
  },
  toggleAskAthenaPinned: (userId) =>
    set((state) => {
      const next = !state.askAthenaPinned;
      const targetUserId = userId || state.activeUserId;
      try {
        const key = getUserScopedKey("app_ask_athena_pinned", targetUserId);
        localStorage.setItem(key, String(next));
      } catch {
        // ignore storage error
      }
      return { askAthenaPinned: next };
    }),
  setActiveModal: (modalName) => set({ activeModal: modalName }),
}));

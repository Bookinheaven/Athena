import { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { AuthContext } from './AuthContext';
import { getUserScopedKey } from '../services/userStateService';
import userService from '../services/userService';
import { AVAILABLE_THEMES } from '../src/styles/themes/catalog.js';

export { AVAILABLE_THEMES };

export const DEFAULT_THEME = 'light';
const VALID_THEME_IDS = new Set(AVAILABLE_THEMES.map((t) => t.id));
const ALL_CSS_THEME_CLASSES = AVAILABLE_THEMES
  .filter((t) => t.id !== 'system')
  .map((t) => `theme-${t.id}`);

export function isValidThemeId(themeId) {
  return typeof themeId === 'string' && VALID_THEME_IDS.has(themeId);
}

export function resolveInitialTheme({ userId, backendTheme, storage = typeof localStorage !== 'undefined' ? localStorage : null } = {}) {
  try {
    if (userId && storage) {
      const userScoped = storage.getItem(getUserScopedKey('app-theme', userId));
      if (isValidThemeId(userScoped)) return userScoped;
    }
    if (isValidThemeId(backendTheme)) return backendTheme;
    if (storage) {
      const localTheme = storage.getItem('app-theme');
      if (isValidThemeId(localTheme)) return localTheme;
    }
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return DEFAULT_THEME;
}

export function applyThemeClasses(root, resolvedThemeId, prefersDark = false) {
  if (!root || !root.classList) return;
  const activeId = isValidThemeId(resolvedThemeId) ? resolvedThemeId : DEFAULT_THEME;
  root.classList.remove('dark', ...ALL_CSS_THEME_CLASSES);

  const effectiveId =
    activeId === 'system' ? (prefersDark ? 'dark' : 'light') : activeId;
  const isDark = effectiveId !== 'light';

  if (isDark) {
    root.classList.add('dark', `theme-${effectiveId}`);
  } else {
    root.classList.add('theme-light');
  }
  if (root.style) {
    root.style.colorScheme = isDark ? 'dark' : 'light';
  }
}

const ThemeContext = createContext();

export const useTheme = () => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};

export function resolveToggledTheme(currentTheme, prefersDark = false) {
  if (currentTheme === 'light') return 'dark';
  if (currentTheme === 'system') return prefersDark ? 'light' : 'dark';
  return 'light';
}

export const ThemeProvider = ({ children }) => {
  const auth = useContext(AuthContext);
  const user = auth?.user;
  const userId = user?.id;

  const currentUserIdRef = useRef(userId);
  currentUserIdRef.current = userId;

  const [theme, setThemeState] = useState(() =>
    resolveInitialTheme({
      userId,
      backendTheme: user?.settings?.theme,
    })
  );

  const [showThemeModal, setShowThemeModal] = useState(false);

  const themeRef = useRef(theme);
  themeRef.current = theme;

  // Sync theme when user identity or backend theme changes
  useEffect(() => {
    if (!userId) {
      const localSaved =
        typeof localStorage !== 'undefined' ? localStorage.getItem('app-theme') : null;
      const fallback = isValidThemeId(localSaved) ? localSaved : DEFAULT_THEME;
      setThemeState((prev) => (prev === fallback ? prev : fallback));
      return;
    }

    const backendTheme = user?.settings?.theme;
    const cachedTheme =
      typeof localStorage !== 'undefined'
        ? localStorage.getItem(getUserScopedKey('app-theme', userId))
        : null;
    const localTheme =
      typeof localStorage !== 'undefined' ? localStorage.getItem('app-theme') : null;
    const targetTheme =
      (isValidThemeId(backendTheme) && backendTheme) ||
      (isValidThemeId(cachedTheme) && cachedTheme) ||
      (isValidThemeId(localTheme) && localTheme) ||
      DEFAULT_THEME;

    setThemeState((prev) => (prev === targetTheme ? prev : targetTheme));
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(getUserScopedKey('app-theme', userId), targetTheme);
      localStorage.setItem('app-theme', targetTheme);
    }
  }, [userId, user?.settings?.theme]);

  // Apply DOM classes and color-scheme on theme change
  useEffect(() => {
    const activeUserId = currentUserIdRef.current;
    if (typeof localStorage !== 'undefined') {
      if (activeUserId) {
        localStorage.setItem(getUserScopedKey('app-theme', activeUserId), theme);
      }
      localStorage.setItem('app-theme', theme);
    }

    if (typeof document === 'undefined') return undefined;
    const root = document.documentElement;

    if (theme === 'system' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const applySystemTheme = (e) => {
        applyThemeClasses(root, 'system', Boolean(e.matches));
      };
      applySystemTheme(mediaQuery);
      mediaQuery.addEventListener('change', applySystemTheme);
      return () => mediaQuery.removeEventListener('change', applySystemTheme);
    }

    applyThemeClasses(root, theme, false);
    return undefined;
  }, [theme]);

  const setTheme = useCallback((newThemeOrUpdater) => {
    const resolvedTheme =
      typeof newThemeOrUpdater === 'function'
        ? newThemeOrUpdater(themeRef.current)
        : newThemeOrUpdater;

    if (!isValidThemeId(resolvedTheme)) return;

    themeRef.current = resolvedTheme;
    setThemeState(resolvedTheme);

    const activeUserId = currentUserIdRef.current;
    if (typeof localStorage !== 'undefined') {
      if (activeUserId) {
        localStorage.setItem(getUserScopedKey('app-theme', activeUserId), resolvedTheme);
      }
      localStorage.setItem('app-theme', resolvedTheme);
    }

    if (activeUserId) {
      userService.updateSettings({ theme: resolvedTheme }, 'theme').catch((err) => {
        console.error('[ThemeContext] Failed to persist theme to backend:', err);
      });
    }
  }, []);

  const toggleTheme = useCallback(() => {
    const prefersDark =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    const nextTheme = resolveToggledTheme(themeRef.current, prefersDark);
    setTheme(nextTheme);
  }, [setTheme]);

  const value = useMemo(
    () => ({
      theme,
      setTheme,
      toggleTheme,
      showThemeModal,
      setShowThemeModal,
      availableThemes: AVAILABLE_THEMES,
    }),
    [theme, setTheme, toggleTheme, showThemeModal]
  );

  return (
    <ThemeContext.Provider value={value}>
      {children}
    </ThemeContext.Provider>
  );
};
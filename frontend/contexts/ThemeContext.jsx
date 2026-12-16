import { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { AuthContext } from './AuthContext';
import { getUserScopedKey } from '../services/userStateService';
import userService from '../services/userService';
import { AVAILABLE_THEMES } from '../src/styles/themes/catalog.js';

export { AVAILABLE_THEMES };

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

  const [theme, setThemeState] = useState(() => {
    const saved = userId
      ? localStorage.getItem(getUserScopedKey('app-theme', userId))
      : localStorage.getItem('app-theme');
    return saved || user?.settings?.theme || 'dark';
  });

  const [showThemeModal, setShowThemeModal] = useState(false);

  const themeRef = useRef(theme);
  themeRef.current = theme;

  // Sync theme when user identity or backend theme changes
  useEffect(() => {
    if (!userId) {
      const fallback = localStorage.getItem('app-theme') || 'dark';
      setThemeState(fallback);
      return;
    }

    const backendTheme = user?.settings?.theme;
    const cachedTheme = localStorage.getItem(getUserScopedKey('app-theme', userId));
    const targetTheme = backendTheme || cachedTheme || 'dark';

    setThemeState(targetTheme);
    localStorage.setItem(getUserScopedKey('app-theme', userId), targetTheme);
  }, [userId, user?.settings?.theme]);

  // Apply DOM classes on theme change
  useEffect(() => {
    const activeUserId = currentUserIdRef.current;
    if (activeUserId) {
      localStorage.setItem(getUserScopedKey('app-theme', activeUserId), theme);
    } else {
      localStorage.setItem('app-theme', theme);
    }

    const root = document.documentElement;

    const allThemeClasses = AVAILABLE_THEMES
      .filter(t => t.id !== 'system')
      .map(t => `theme-${t.id}`);

    root.classList.remove('dark', ...allThemeClasses);

    if (theme === 'system') {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const applySystemTheme = (e) => {
        if (e.matches) {
          root.classList.add('dark', 'theme-dark');
          root.classList.remove('theme-light');
        } else {
          root.classList.remove('dark', 'theme-dark');
          root.classList.add('theme-light');
        }
      };
      if (mediaQuery.matches) {
        root.classList.add('dark', 'theme-dark');
      } else {
        root.classList.add('theme-light');
      }
      mediaQuery.addEventListener('change', applySystemTheme);
      return () => mediaQuery.removeEventListener('change', applySystemTheme);
    } else if (theme === 'dark') {
      root.classList.add('dark', 'theme-dark');
    } else if (theme === 'light') {
      root.classList.add('theme-light');
      root.classList.remove('dark');
    } else {
      root.classList.add('dark', `theme-${theme}`);
    }
  }, [theme]);

  const setTheme = useCallback((newThemeOrUpdater) => {
    const resolvedTheme =
      typeof newThemeOrUpdater === 'function'
        ? newThemeOrUpdater(themeRef.current)
        : newThemeOrUpdater;

    if (typeof resolvedTheme !== 'string' || !resolvedTheme) return;

    themeRef.current = resolvedTheme;
    setThemeState(resolvedTheme);

    const activeUserId = currentUserIdRef.current;
    if (activeUserId) {
      localStorage.setItem(getUserScopedKey('app-theme', activeUserId), resolvedTheme);
      userService.updateSettings({ theme: resolvedTheme }, 'theme').catch((err) => {
        console.error('[ThemeContext] Failed to persist theme to backend:', err);
      });
    } else {
      localStorage.setItem('app-theme', resolvedTheme);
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

  return (
    <ThemeContext.Provider
      value={{
        theme,
        setTheme,
        toggleTheme,
        showThemeModal,
        setShowThemeModal,
        availableThemes: AVAILABLE_THEMES
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};
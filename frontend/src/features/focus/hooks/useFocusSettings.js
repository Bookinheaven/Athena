// ─────────────────────────────────────────────────────────────────────────────
// useFocusSettings
//
// User-scoped session settings hook.
//
// Backend settings are the authoritative source of truth; user-scoped
// localStorage keys (`getUserScopedKey`) act strictly as a fast boot cache
// synchronized whenever backend settings are fetched, saved, reset, or
// received on authentication.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect, useCallback, useRef } from 'react';
import {
  getUserScopedKey,
  registerTransientCacheCleaner,
} from '../../../../services/userStateService.js';
import userService from '../../../../services/userService.js';
import { APP_EVENTS } from '@/config/events';

const inFlightSettingsFetchByUser = new Map();

registerTransientCacheCleaner(() => {
  inFlightSettingsFetchByUser.clear();
});

function fetchSessionSettingsCoalesced(userId) {
  const key = String(userId);
  if (inFlightSettingsFetchByUser.has(key)) {
    return inFlightSettingsFetchByUser.get(key);
  }
  const reqPromise = userService.getSettings('session');
  inFlightSettingsFetchByUser.set(key, reqPromise);
  const cleanup = () => {
    if (inFlightSettingsFetchByUser.get(key) === reqPromise) {
      inFlightSettingsFetchByUser.delete(key);
    }
  };
  reqPromise.then(cleanup, cleanup);
  return reqPromise;
}

export const DEFAULT_FOCUS_DURATION_SECONDS = 25 * 60; // 1500s
export const MIN_FOCUS_DURATION_SECONDS = 300;
export const MAX_FOCUS_DURATION_SECONDS = 14400;

const DEFAULTS = {
  focusDuration:     DEFAULT_FOCUS_DURATION_SECONDS,
  breakDuration:     5 * 60,  // seconds
  autoStartBreaks:   true,
  breaksNumber:      4,
  skipBreaks:        false,
  confirmReset:      true,
  soundOnTransition: true,
  isSoundEnabled:    true,
};

function readLocal(key, defaultValue) {
  try {
    if (typeof localStorage === 'undefined') return defaultValue;
    const raw = localStorage.getItem(key);
    if (raw === null) return defaultValue;
    return JSON.parse(raw);
  } catch {
    return defaultValue;
  }
}

function writeLocal(key, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* ignore */ }
}

function isValidFocusDuration(val) {
  const num = Number(val);
  return (
    Number.isInteger(num) &&
    num >= MIN_FOCUS_DURATION_SECONDS &&
    num <= MAX_FOCUS_DURATION_SECONDS
  );
}

function readScopedSettings(userId) {
  const result = {};
  for (const [k, def] of Object.entries(DEFAULTS)) {
    if (!userId) {
      result[k] = def;
    } else {
      const scopedKey = getUserScopedKey(k, userId);
      result[k] = readLocal(scopedKey, def);
    }
  }
  return result;
}

/**
 * Overwrites user-scoped localStorage cache entries from an authoritative
 * backend session settings object (e.g. from /api/auth/me, login, switch-account).
 */
export function syncFocusSettingsCache(userId, sessionSettings) {
  if (!userId || !sessionSettings || typeof sessionSettings !== 'object') return null;
  const merged = {};
  for (const [k, def] of Object.entries(DEFAULTS)) {
    const val = sessionSettings[k] ?? def;
    writeLocal(getUserScopedKey(k, userId), val);
    merged[k] = val;
  }
  return merged;
}

function emitFocusSettingsChanged(userId, settings, sourceHookId = null) {
  if (typeof window === 'undefined' || !userId || !settings) return;
  try {
    window.dispatchEvent(
      new CustomEvent(APP_EVENTS.FOCUS_SETTINGS_CHANGED, {
        detail: { userId: String(userId), settings, sourceHookId },
      })
    );
  } catch { /* ignore */ }
}

/**
 * Resolves the user's persisted default focus-session length in seconds.
 * Prioritizes authoritative backend user settings first, falling back to the
 * user-scoped localStorage cache (only when userId is present), then 1500s.
 */
export function getPreferredFocusDurationSeconds(userId, fallbackUser = null) {
  if (!userId) return DEFAULT_FOCUS_DURATION_SECONDS;

  const matchesUser =
    !fallbackUser?.id || String(fallbackUser.id) === String(userId);
  if (matchesUser) {
    const userVal = fallbackUser?.settings?.session?.focusDuration;
    if (isValidFocusDuration(userVal)) {
      return Number(userVal);
    }
  }

  if (typeof localStorage !== 'undefined') {
    const scopedKey = getUserScopedKey('focusDuration', userId);
    const localVal = readLocal(scopedKey, null);
    if (isValidFocusDuration(localVal)) {
      return Number(localVal);
    }
  }

  return DEFAULT_FOCUS_DURATION_SECONDS;
}

/**
 * @param {string | undefined} userId
 */
export function useFocusSettings(userId) {
  const [isLoading, setIsLoading] = useState(Boolean(userId));
  const hookIdRef = useRef(`fs_${Math.random().toString(36).slice(2)}`);
  const [settings, setSettings] = useState(() => readScopedSettings(userId));
  const lastAuthoritativeRef = useRef(readScopedSettings(userId));
  const seqByKeyRef = useRef({});
  const inFlightExactRef = useRef(new Map());

  // Reset to scoped settings immediately when userId changes & hydrate from backend
  useEffect(() => {
    let active = true;
    const initial = readScopedSettings(userId);
    setSettings(initial);
    lastAuthoritativeRef.current = initial;

    if (!userId) {
      setIsLoading(false);
      return () => { active = false; };
    }

    setIsLoading(true);
    fetchSessionSettingsCoalesced(userId)
      .then((res) => {
        if (!active || !res?.settings) return;
        const merged = syncFocusSettingsCache(userId, res.settings);
        if (merged) {
          lastAuthoritativeRef.current = merged;
          setSettings(merged);
          emitFocusSettingsChanged(userId, merged, hookIdRef.current);
        }
      })
      .catch((err) => {
        if (active) {
          console.error('[useFocusSettings] Backend settings fetch failed:', err);
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [userId]);

  // Synchronize across sibling hook instances (e.g., FocusSettings -> FocusContext)
  useEffect(() => {
    if (typeof window === 'undefined' || !userId) return undefined;
    const handler = (event) => {
      const detail = event?.detail;
      if (!detail || String(detail.userId) !== String(userId)) return;
      if (detail.sourceHookId === hookIdRef.current) return;
      if (detail.settings && typeof detail.settings === 'object') {
        lastAuthoritativeRef.current = { ...DEFAULTS, ...detail.settings };
        setSettings(lastAuthoritativeRef.current);
      }
    };
    window.addEventListener(APP_EVENTS.FOCUS_SETTINGS_CHANGED, handler);
    return () => window.removeEventListener(APP_EVENTS.FOCUS_SETTINGS_CHANGED, handler);
  }, [userId]);

  const setSetting = useCallback((key, value) => {
    if (userId) {
      writeLocal(getUserScopedKey(key, userId), value);
    }
    setSettings((prev) => ({ ...prev, [key]: value }));
  }, [userId]);

  const saveSettingsToBackend = useCallback(async (changed) => {
    if (!userId || !changed || typeof changed !== 'object') {
      return { ok: true, settings: lastAuthoritativeRef.current };
    }
    const entries = Object.entries(changed);
    if (entries.length === 0) {
      return { ok: true, settings: lastAuthoritativeRef.current };
    }

    const signature = JSON.stringify(
      entries.slice().sort(([a], [b]) => a.localeCompare(b))
    );
    const existingInFlight = inFlightExactRef.current.get(signature);
    if (existingInFlight) {
      return existingInFlight;
    }

    const callSeq = {};
    for (const [k] of entries) {
      const nextSeq = (seqByKeyRef.current[k] || 0) + 1;
      seqByKeyRef.current[k] = nextSeq;
      callSeq[k] = nextSeq;
    }

    const savePromise = (async () => {
      try {
        const res = await userService.updateSettings(changed, 'session');
        const serverSettings = res?.settings || {
          ...lastAuthoritativeRef.current,
          ...changed,
        };

        const mergedAuth = { ...lastAuthoritativeRef.current };
        for (const [k, def] of Object.entries(DEFAULTS)) {
          if (callSeq[k] !== undefined) {
            if (callSeq[k] === seqByKeyRef.current[k]) {
              mergedAuth[k] = serverSettings[k] ?? changed[k] ?? def;
            }
          } else if (serverSettings[k] !== undefined) {
            mergedAuth[k] = serverSettings[k];
          }
        }
        lastAuthoritativeRef.current = mergedAuth;
        syncFocusSettingsCache(userId, mergedAuth);

        setSettings((prev) => {
          const next = { ...prev };
          for (const [k] of Object.entries(DEFAULTS)) {
            if (callSeq[k] !== undefined) {
              if (callSeq[k] === seqByKeyRef.current[k]) {
                next[k] = mergedAuth[k];
              }
            } else if (!seqByKeyRef.current[k] || prev[k] === undefined) {
              next[k] = mergedAuth[k];
            }
          }
          return next;
        });

        emitFocusSettingsChanged(userId, mergedAuth, hookIdRef.current);
        return { ok: true, settings: mergedAuth };
      } catch (err) {
        console.error('[useFocusSettings] Backend settings save failed:', err);
        const authoritative = lastAuthoritativeRef.current || { ...DEFAULTS };
        // Roll back only the keys from this failed call that weren't superseded by a newer edit
        setSettings((prev) => {
          const next = { ...prev };
          for (const [k] of entries) {
            if (callSeq[k] === seqByKeyRef.current[k]) {
              next[k] = authoritative[k] ?? DEFAULTS[k];
              writeLocal(getUserScopedKey(k, userId), next[k]);
            }
          }
          return next;
        });
        return { ok: false, error: err };
      } finally {
        if (inFlightExactRef.current.get(signature) === savePromise) {
          inFlightExactRef.current.delete(signature);
        }
      }
    })();

    inFlightExactRef.current.set(signature, savePromise);
    return savePromise;
  }, [userId]);

  const resetSettings = useCallback(async () => {
    try {
      setIsLoading(true);
      const res = await userService.resetSettings('session');
      const serverSession = res?.settings || DEFAULTS;
      const merged = userId
        ? syncFocusSettingsCache(userId, serverSession) || { ...DEFAULTS }
        : { ...DEFAULTS };
      lastAuthoritativeRef.current = merged;
      setSettings(merged);
      if (userId) {
        emitFocusSettingsChanged(userId, merged, hookIdRef.current);
      }
      return merged;
    } catch (err) {
      console.error('[useFocusSettings] Reset failed:', err);
      throw err;
    } finally {
      setIsLoading(false);
    }
  }, [userId]);

  return { settings, setSetting, saveSettingsToBackend, resetSettings, isLoading };
}

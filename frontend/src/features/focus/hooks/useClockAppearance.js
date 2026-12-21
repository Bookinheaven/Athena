import { useState, useEffect, useCallback, useMemo } from "react";
import { getUserScopedKey } from "@services/userStateService";

export const CLOCK_APPEARANCE_STORAGE_PREFIX = "focus_clock_appearance_v1";
export const CLOCK_APPEARANCE_EVENT = "athena:clock-appearance-changed";

export const DEFAULT_CLOCK_APPEARANCE = {
  clockTheme: "classic",
  dialSize: "standard",
  showRing: true,
  ringBehavior: "fill",
  ringThickness: "standard",
  showRingGlow: true,
  showAmbientGlow: false,
  glowIntensity: "standard",
  glowSpread: "standard",
  showPhaseBadge: true,
  showDurationPresets: true,
  showSegmentCounters: true,
};

const VALID_THEMES = new Set(["classic", "digital", "minimal", "segmented"]);
const VALID_DIAL_SIZES = new Set(["compact", "standard", "large"]);
const VALID_RING_BEHAVIORS = new Set(["fill", "countdown"]);
const VALID_THICKNESS = new Set(["thin", "standard", "bold"]);
const VALID_INTENSITY = new Set(["subtle", "standard", "vivid"]);
const VALID_SPREAD = new Set(["tight", "standard", "wide"]);

export function normalizeClockAppearance(raw = null) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  return {
    clockTheme: VALID_THEMES.has(src.clockTheme)
      ? src.clockTheme
      : DEFAULT_CLOCK_APPEARANCE.clockTheme,
    dialSize: VALID_DIAL_SIZES.has(src.dialSize)
      ? src.dialSize
      : DEFAULT_CLOCK_APPEARANCE.dialSize,
    showRing:
      typeof src.showRing === "boolean"
        ? src.showRing
        : DEFAULT_CLOCK_APPEARANCE.showRing,
    ringBehavior: VALID_RING_BEHAVIORS.has(src.ringBehavior)
      ? src.ringBehavior
      : DEFAULT_CLOCK_APPEARANCE.ringBehavior,
    ringThickness: VALID_THICKNESS.has(src.ringThickness)
      ? src.ringThickness
      : DEFAULT_CLOCK_APPEARANCE.ringThickness,
    showRingGlow:
      typeof src.showRingGlow === "boolean"
        ? src.showRingGlow
        : DEFAULT_CLOCK_APPEARANCE.showRingGlow,
    showAmbientGlow:
      typeof src.showAmbientGlow === "boolean"
        ? src.showAmbientGlow
        : DEFAULT_CLOCK_APPEARANCE.showAmbientGlow,
    glowIntensity: VALID_INTENSITY.has(src.glowIntensity)
      ? src.glowIntensity
      : DEFAULT_CLOCK_APPEARANCE.glowIntensity,
    glowSpread: VALID_SPREAD.has(src.glowSpread)
      ? src.glowSpread
      : DEFAULT_CLOCK_APPEARANCE.glowSpread,
    showPhaseBadge:
      typeof src.showPhaseBadge === "boolean"
        ? src.showPhaseBadge
        : DEFAULT_CLOCK_APPEARANCE.showPhaseBadge,
    showDurationPresets:
      typeof src.showDurationPresets === "boolean"
        ? src.showDurationPresets
        : DEFAULT_CLOCK_APPEARANCE.showDurationPresets,
    showSegmentCounters:
      typeof src.showSegmentCounters === "boolean"
        ? src.showSegmentCounters
        : DEFAULT_CLOCK_APPEARANCE.showSegmentCounters,
  };
}

export function isClockAppearanceDefault(config) {
  const normalized = normalizeClockAppearance(config);
  return Object.keys(DEFAULT_CLOCK_APPEARANCE).every(
    (key) => normalized[key] === DEFAULT_CLOCK_APPEARANCE[key]
  );
}

export function loadClockAppearance(userId = null) {
  try {
    if (typeof localStorage === "undefined") return { ...DEFAULT_CLOCK_APPEARANCE };
    const key = getUserScopedKey(CLOCK_APPEARANCE_STORAGE_PREFIX, userId);
    const raw = localStorage.getItem(key);
    if (!raw) return { ...DEFAULT_CLOCK_APPEARANCE };
    return normalizeClockAppearance(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_CLOCK_APPEARANCE };
  }
}

export function saveClockAppearance(userId, nextConfig) {
  const normalized = normalizeClockAppearance(nextConfig);
  const key = getUserScopedKey(CLOCK_APPEARANCE_STORAGE_PREFIX, userId);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(key, JSON.stringify(normalized));
    }
  } catch {
    // Ignore storage quota/access errors
  }

  if (
    typeof window !== "undefined" &&
    typeof window.dispatchEvent === "function" &&
    typeof CustomEvent === "function"
  ) {
    window.dispatchEvent(
      new CustomEvent(CLOCK_APPEARANCE_EVENT, {
        detail: { userId: userId || null, config: normalized },
      })
    );
  }
  return normalized;
}

export function resetStoredClockAppearance(userId = null) {
  const key = getUserScopedKey(CLOCK_APPEARANCE_STORAGE_PREFIX, userId);
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
  return saveClockAppearance(userId, DEFAULT_CLOCK_APPEARANCE);
}

export function useClockAppearance(userId = null) {
  const [clockAppearance, setClockAppearance] = useState(() =>
    loadClockAppearance(userId)
  );

  useEffect(() => {
    setClockAppearance(loadClockAppearance(userId));
  }, [userId]);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.addEventListener !== "function"
    ) {
      return undefined;
    }

    const handleSync = (e) => {
      const detail = e?.detail;
      if (!detail || (detail.userId || null) !== (userId || null)) return;
      if (detail.config) {
        setClockAppearance(normalizeClockAppearance(detail.config));
      }
    };

    const handleStorage = (e) => {
      const expectedKey = getUserScopedKey(CLOCK_APPEARANCE_STORAGE_PREFIX, userId);
      if (e?.key !== expectedKey) return;
      setClockAppearance(loadClockAppearance(userId));
    };

    window.addEventListener(CLOCK_APPEARANCE_EVENT, handleSync);
    window.addEventListener("storage", handleStorage);
    return () => {
      window.removeEventListener(CLOCK_APPEARANCE_EVENT, handleSync);
      window.removeEventListener("storage", handleStorage);
    };
  }, [userId]);

  const updateClockAppearance = useCallback(
    (patchOrUpdater) => {
      setClockAppearance((prev) => {
        const nextRaw =
          typeof patchOrUpdater === "function"
            ? patchOrUpdater(prev)
            : { ...prev, ...patchOrUpdater };
        return saveClockAppearance(userId, nextRaw);
      });
    },
    [userId]
  );

  const resetClockAppearance = useCallback(() => {
    const defaults = resetStoredClockAppearance(userId);
    setClockAppearance(defaults);
    return defaults;
  }, [userId]);

  const isDefault = useMemo(
    () => isClockAppearanceDefault(clockAppearance),
    [clockAppearance]
  );

  return {
    clockAppearance,
    updateClockAppearance,
    resetClockAppearance,
    isDefaultClockAppearance: isDefault,
  };
}

export default useClockAppearance;

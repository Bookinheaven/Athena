import React from "react";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderToString } from "react-dom/server";
import {
  DEFAULT_CLOCK_APPEARANCE,
  normalizeClockAppearance,
  isClockAppearanceDefault,
  loadClockAppearance,
  saveClockAppearance,
  resetStoredClockAppearance,
} from "../hooks/useClockAppearance.js";
import { ClockAppearanceSettings } from "../components/settings/ClockAppearanceSettings.jsx";

function installMemoryStorage() {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  return store;
}

describe("useClockAppearance & ClockAppearanceSettings", () => {
  beforeEach(() => {
    installMemoryStorage();
  });

  it("normalizes invalid clock values back to safe defaults", () => {
    const res = normalizeClockAppearance({
      clockTheme: "nonexistent",
      dialSize: "huge",
      ringBehavior: "invalid",
      ringThickness: "giant",
      glowIntensity: "blinding",
      glowSpread: "infinite",
      showRing: "yes",
    });
    expect(res).toEqual(DEFAULT_CLOCK_APPEARANCE);
  });

  it("persists per-user clock appearance and resets cleanly back to defaults", () => {
    expect(isClockAppearanceDefault(DEFAULT_CLOCK_APPEARANCE)).toBe(true);

    saveClockAppearance("user-a", {
      clockTheme: "digital",
      dialSize: "large",
      showAmbientGlow: true,
      ringBehavior: "countdown",
    });

    const userA = loadClockAppearance("user-a");
    const userB = loadClockAppearance("user-b");

    expect(userA.clockTheme).toBe("digital");
    expect(userA.dialSize).toBe("large");
    expect(userA.showAmbientGlow).toBe(true);
    expect(userA.ringBehavior).toBe("countdown");
    expect(isClockAppearanceDefault(userA)).toBe(false);

    // Account isolation
    expect(userB).toEqual(DEFAULT_CLOCK_APPEARANCE);
    expect(userB.showAmbientGlow).toBe(false);

    // Reset restores defaults cleanly
    const afterReset = resetStoredClockAppearance("user-a");
    expect(afterReset).toEqual(DEFAULT_CLOCK_APPEARANCE);
    expect(loadClockAppearance("user-a")).toEqual(DEFAULT_CLOCK_APPEARANCE);
    expect(isClockAppearanceDefault(afterReset)).toBe(true);
  });

  it("renders studio ClockAppearanceSettings with live preview and state switcher", () => {
    const html = renderToString(
      <ClockAppearanceSettings
        value={{ ...DEFAULT_CLOCK_APPEARANCE, clockTheme: "segmented", dialSize: "large" }}
        onChange={vi.fn()}
        onReset={vi.fn()}
        idPrefix="test-studio-clock"
      />
    );
    expect(html).toContain("Live Preview");
    expect(html).toContain("Clock theme");
    expect(html).toContain("Dial size");
    expect(html).toContain("Reset Clock");
    expect(html).toContain("Custom clock style active.");
  });

  it("renders compact ClockAppearanceSettings with Reset Clock disabled on defaults", () => {
    const html = renderToString(
      <ClockAppearanceSettings
        compact={true}
        value={DEFAULT_CLOCK_APPEARANCE}
        onChange={vi.fn()}
        onReset={vi.fn()}
        idPrefix="test-drawer-clock"
      />
    );
    expect(html).not.toContain("Live Preview");
    expect(html).toContain("Reset Clock");
    expect(html).toContain("Using default clock style.");
  });
});

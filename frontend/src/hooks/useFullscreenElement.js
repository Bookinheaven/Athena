import { useState, useEffect } from "react";

/**
 * Returns the active DOM fullscreen element when valid for React portal mounting.
 * Re-syncs automatically on `fullscreenchange`.
 */
export function getActiveFullscreenPortalContainer() {
  if (typeof document === "undefined") return undefined;
  const el = document.fullscreenElement;
  if (el && typeof el.appendChild === "function") {
    return el;
  }
  return undefined;
}

export function useFullscreenElement() {
  const [fullscreenEl, setFullscreenEl] = useState(() =>
    getActiveFullscreenPortalContainer() || null
  );

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const syncFullscreen = () => {
      setFullscreenEl(getActiveFullscreenPortalContainer() || null);
    };
    syncFullscreen();
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  return fullscreenEl;
}

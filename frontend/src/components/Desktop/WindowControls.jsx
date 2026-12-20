import React, { useState, useEffect } from "react";
import { cn } from "@/lib/utils";

/**
 * Custom Electron window controls (Minimize, Maximize/Restore, Close).
 * Returns null in normal web browsers where window.electronAPI is absent.
 */
export function useElectronWindowState() {
  const [isDesktop, setIsDesktop] = useState(
    () => typeof window !== "undefined" && Boolean(window.electronAPI)
  );
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !window.electronAPI) {
      setIsDesktop(false);
      return undefined;
    }

    setIsDesktop(true);
    let active = true;

    if (typeof window.electronAPI.isMaximized === "function") {
      window.electronAPI
        .isMaximized()
        .then((val) => {
          if (active) setIsMaximized(Boolean(val));
        })
        .catch(() => {});
    }

    const unsubscribe =
      typeof window.electronAPI.onMaximizedChange === "function"
        ? window.electronAPI.onMaximizedChange((maximized) => {
            if (active) setIsMaximized(Boolean(maximized));
          })
        : null;

    return () => {
      active = false;
      if (typeof unsubscribe === "function") unsubscribe();
    };
  }, []);

  return { isDesktop, isMaximized };
}

export const WindowControls = ({ className }) => {
  const { isDesktop, isMaximized } = useElectronWindowState();

  if (!isDesktop) return null;

  const handleMinimize = () => window.electronAPI?.minimize?.();
  const handleMaximize = () => window.electronAPI?.maximize?.();
  const handleClose = () => window.electronAPI?.close?.();

  return (
    <div
      className={cn("flex items-center h-full shrink-0", className)}
      style={{ WebkitAppRegion: "no-drag" }}
    >
      <button
        type="button"
        onClick={handleMinimize}
        aria-label="Minimize window"
        title="Minimize"
        className="w-11 h-full inline-flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary/80 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M19 12H5" />
        </svg>
      </button>

      <button
        type="button"
        onClick={handleMaximize}
        aria-label={isMaximized ? "Restore window" : "Maximize window"}
        title={isMaximized ? "Restore" : "Maximize"}
        className="w-11 h-full inline-flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-secondary/80 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {isMaximized ? (
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M8 8V4h12v12h-4M4 8h12v12H4V8z" />
          </svg>
        ) : (
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <rect x="4.5" y="4.5" width="15" height="15" rx="1.5" strokeWidth={1.6} />
          </svg>
        )}
      </button>

      <button
        type="button"
        onClick={handleClose}
        aria-label="Close window"
        title="Close"
        className="w-12 h-full inline-flex items-center justify-center text-muted-foreground hover:bg-destructive hover:text-destructive-foreground motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.6} d="M6 18L18 6M6 6l12 12" />
        </svg>
      </button>
    </div>
  );
};

export default WindowControls;

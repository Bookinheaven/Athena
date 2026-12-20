import React, { useState, useEffect, useRef } from "react";
import { Volume2, ShieldCheck, Check, Loader2, AlertCircle } from "lucide-react";
import { useAuth } from "@contexts/AuthContext";
import { useFocusSettings } from "@/features/focus/hooks/useFocusSettings";
import {
  getBrowserNotificationsEnabled,
  setBrowserNotificationsEnabled,
} from "@/features/focus/utils/transitionFeedback";
import { APP_CONFIG } from "@/config/branding";

function readBrowserNotificationPermission() {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.permission || "default";
}

export const NotificationSettings = () => {
  const { user } = useAuth();
  const userId = user?.id;
  const { settings, setSetting, saveSettingsToBackend } = useFocusSettings(userId);
  const [saveStatus, setSaveStatus] = useState("idle"); // 'idle' | 'saving' | 'saved' | 'error'
  const [saveError, setSaveError] = useState("");
  const [browserNotifications, setBrowserNotifications] = useState(() =>
    getBrowserNotificationsEnabled(userId)
  );
  const [permissionState, setPermissionState] = useState(() =>
    readBrowserNotificationPermission()
  );
  const saveTimerRef = useRef(null);
  const saveSeqRef = useRef(0);
  const lastFailedActionRef = useRef(null);

  useEffect(() => {
    setBrowserNotifications(getBrowserNotificationsEnabled(userId));
    setPermissionState(readBrowserNotificationPermission());
  }, [userId]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, []);

  const persistToggle = async (key, targetValue) => {
    saveSeqRef.current += 1;
    const seq = saveSeqRef.current;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    setSaveError("");
    setSaveStatus("saving");
    setSetting(key, targetValue);

    const res = await saveSettingsToBackend({ [key]: targetValue });
    if (seq !== saveSeqRef.current) return;

    if (res?.ok === false) {
      lastFailedActionRef.current = () => persistToggle(key, targetValue);
      setSaveError(res?.error?.message || "Could not save audio preference.");
      setSaveStatus("error");
      return;
    }

    lastFailedActionRef.current = null;
    setSaveStatus("saved");
    saveTimerRef.current = setTimeout(() => {
      setSaveStatus((curr) => (curr === "saved" ? "idle" : curr));
    }, 1800);
  };

  const handleToggle = (key) => {
    const updated = !settings[key];
    return persistToggle(key, updated);
  };

  const handleToggleBrowserNotifications = async () => {
    const currentPerm = readBrowserNotificationPermission();
    setPermissionState(currentPerm);

    if (currentPerm === "unsupported") {
      setBrowserNotifications(false);
      setBrowserNotificationsEnabled(userId, false);
      return;
    }

    if (browserNotifications) {
      setBrowserNotifications(false);
      setBrowserNotificationsEnabled(userId, false);
      return;
    }

    if (currentPerm === "denied") {
      setBrowserNotifications(false);
      setBrowserNotificationsEnabled(userId, false);
      return;
    }

    let nextPerm = currentPerm;
    if (currentPerm === "default" && typeof Notification?.requestPermission === "function") {
      try {
        nextPerm = await Notification.requestPermission();
      } catch {
        nextPerm = "denied";
      }
      setPermissionState(nextPerm);
    }

    const enabled = nextPerm === "granted";
    setBrowserNotifications(enabled);
    setBrowserNotificationsEnabled(userId, enabled);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-foreground tracking-tight">
            Audio &amp; Alerts
          </h2>
          <p className="text-xs text-muted-foreground mt-0.5">
            Manage audio alerts and feedback cues during execution sessions.
          </p>
        </div>

        {saveStatus === "saving" && (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-secondary text-muted-foreground text-xs font-medium border border-border/60">
            <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" />
            <span>Saving...</span>
          </span>
        )}
        {saveStatus === "saved" && (
          <span
            role="status"
            aria-live="polite"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-success/10 text-success text-xs font-medium border border-success/25 motion-safe:animate-in motion-safe:fade-in"
          >
            <Check className="h-3.5 w-3.5" />
            <span>Saved</span>
          </span>
        )}
        {saveStatus === "error" && (
          <div
            role="alert"
            className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-destructive/10 text-destructive text-xs font-medium border border-destructive/20"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{saveError}</span>
            {lastFailedActionRef.current && (
              <button
                type="button"
                onClick={() => lastFailedActionRef.current?.()}
                className="underline font-semibold hover:opacity-80 cursor-pointer"
              >
                Retry
              </button>
            )}
          </div>
        )}
      </div>

      {/* In-App Audio Cues */}
      <div className="rounded-2xl border border-border/60 bg-card p-6 shadow-xs space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-secondary flex items-center justify-center text-foreground">
            <Volume2 className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-foreground">In-App Audio Signals</h3>
            <p className="text-xs text-muted-foreground">
              Acoustic tones sounded when phase or segment boundaries are crossed.
            </p>
          </div>
        </div>

        <div className="divide-y divide-border/40">
          <div className="flex items-center justify-between py-3">
            <div className="space-y-0.5 pr-4">
              <p className="text-xs font-medium text-foreground">Session Sound Effects</p>
              <p className="text-[11px] text-muted-foreground">
                Play subtle chimes on start, pause, and timer completion.
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-label="Session Sound Effects"
              aria-checked={settings.isSoundEnabled ?? true}
              onClick={() => handleToggle("isSoundEnabled")}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent motion-safe:transition-colors motion-safe:duration-200 ease-in-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                (settings.isSoundEnabled ?? true) ? "bg-primary" : "bg-muted"
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-background shadow-sm ring-0 motion-safe:transition motion-safe:duration-200 ease-in-out ${
                  (settings.isSoundEnabled ?? true) ? "translate-x-4" : "translate-x-0"
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between py-3">
            <div className="space-y-0.5 pr-4">
              <p className="text-xs font-medium text-foreground">Phase Transition Chime</p>
              <p className="text-[11px] text-muted-foreground">
                Ring an alert tone when switching between focus work and break time.
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-label="Phase Transition Chime"
              aria-checked={settings.soundOnTransition ?? true}
              onClick={() => handleToggle("soundOnTransition")}
              className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent motion-safe:transition-colors motion-safe:duration-200 ease-in-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                (settings.soundOnTransition ?? true) ? "bg-primary" : "bg-muted"
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-background shadow-sm ring-0 motion-safe:transition motion-safe:duration-200 ease-in-out ${
                  (settings.soundOnTransition ?? true) ? "translate-x-4" : "translate-x-0"
                }`}
              />
            </button>
          </div>

          <div className="flex items-center justify-between py-3">
            <div className="space-y-0.5 pr-4">
              <p className="text-xs font-medium text-foreground">Browser Transition Notifications</p>
              <p className="text-[11px] text-muted-foreground">
                {permissionState === "denied"
                  ? "Notifications are blocked in your browser settings."
                  : permissionState === "unsupported"
                    ? "Desktop notifications are unavailable in this environment."
                    : "Show an optional desktop notification when focus or break segments finish."}
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-label="Browser Transition Notifications"
              aria-checked={browserNotifications && permissionState === "granted"}
              disabled={permissionState === "denied" || permissionState === "unsupported"}
              onClick={handleToggleBrowserNotifications}
              className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                permissionState === "denied" || permissionState === "unsupported"
                  ? "opacity-50 cursor-not-allowed bg-muted"
                  : browserNotifications && permissionState === "granted"
                    ? "cursor-pointer bg-primary"
                    : "cursor-pointer bg-muted"
              }`}
            >
              <span
                className={`pointer-events-none inline-block h-4 w-4 transform rounded-full bg-background shadow-lg ring-0 transition duration-200 ease-in-out ${
                  browserNotifications && permissionState === "granted"
                    ? "translate-x-4"
                    : "translate-x-0"
                }`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Focus Philosophy Banner */}
      <div className="rounded-2xl border border-border/40 bg-card/60 p-6 shadow-xs space-y-2">
        <div className="flex items-center gap-2 text-foreground text-xs font-semibold">
          <ShieldCheck className="h-4 w-4 text-primary" />
          <span>Distraction-Free Architecture</span>
        </div>
        <p className="text-xs text-muted-foreground leading-relaxed">
          {APP_CONFIG.shortName} prioritizes deep uninterrupted work. Desktop transition alerts remain off by default so external popups only appear if you explicitly enable them.
        </p>
      </div>
    </div>
  );
};

export default NotificationSettings;

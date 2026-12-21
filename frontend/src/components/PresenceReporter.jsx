import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";
import userService from "../../services/userService";

const HEARTBEAT_INTERVAL_MS = 60 * 1000;
const IDLE_AFTER_MS = 3 * 60 * 1000;
const MIN_SEND_GAP_MS = 12 * 1000;

/**
 * Lightweight authenticated presence reporter.
 * Reports online / idle / working status plus coarse route to POST /api/user/presence.
 * Best-effort: never interrupts UI, respects tab visibility, and throttles sends.
 */
export function PresenceReporter({ userId }) {
  const location = useLocation();
  const lastInteractionRef = useRef(Date.now());
  const lastSentAtRef = useRef(0);
  const lastSentStateRef = useRef("");
  const lastSentRouteRef = useRef("");
  const routeRef = useRef(location.pathname || "/dashboard");
  const focusHintRef = useRef({ active: false, title: "" });

  routeRef.current = location.pathname || "/dashboard";

  useEffect(() => {
    if (!userId) return undefined;

    let cancelled = false;

    const computeState = () => {
      if (focusHintRef.current.active) {
        return "working";
      }
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        return "idle";
      }
      const idleMs = Date.now() - lastInteractionRef.current;
      if (idleMs >= IDLE_AFTER_MS) {
        return "idle";
      }
      return "online";
    };

    const sendHeartbeat = (force = false) => {
      if (cancelled) return;
      const now = Date.now();
      const state = computeState();
      const route = routeRef.current;
      const stateChanged = state !== lastSentStateRef.current;
      const routeChanged = route !== lastSentRouteRef.current;

      if (!force && !stateChanged && !routeChanged && now - lastSentAtRef.current < HEARTBEAT_INTERVAL_MS) {
        return;
      }
      if (!force && now - lastSentAtRef.current < MIN_SEND_GAP_MS && !stateChanged) {
        return;
      }

      lastSentAtRef.current = now;
      lastSentStateRef.current = state;
      lastSentRouteRef.current = route;

      userService
        .updatePresence({
          state,
          route,
          activeTaskTitle: state === "working" ? focusHintRef.current.title : "",
        })
        .catch(() => null);
    };

    const markInteraction = () => {
      lastInteractionRef.current = Date.now();
      if (lastSentStateRef.current === "idle") {
        sendHeartbeat(false);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        lastInteractionRef.current = Date.now();
      }
      sendHeartbeat(false);
    };

    const handleFocusEvent = (e) => {
      const detail = e?.detail || {};
      focusHintRef.current = {
        active: Boolean(detail.active),
        title: typeof detail.title === "string" ? detail.title : "",
      };
      sendHeartbeat(false);
    };

    // Initial heartbeat on mount / login
    sendHeartbeat(true);

    const events = ["pointerdown", "keydown", "scroll"];
    for (const evt of events) {
      window.addEventListener(evt, markInteraction, { passive: true });
    }
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("athena:focus-presence", handleFocusEvent);

    const timer = window.setInterval(() => sendHeartbeat(false), HEARTBEAT_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      for (const evt of events) {
        window.removeEventListener(evt, markInteraction);
      }
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("athena:focus-presence", handleFocusEvent);
    };
  }, [userId]);

  // Report coarse route changes cleanly (throttled via MIN_SEND_GAP_MS)
  useEffect(() => {
    if (!userId) return;
    if (location.pathname === lastSentRouteRef.current) return;
    const now = Date.now();
    if (now - lastSentAtRef.current < MIN_SEND_GAP_MS) return;
    lastSentAtRef.current = now;
    lastSentRouteRef.current = location.pathname;
    const state = focusHintRef.current.active
      ? "working"
      : document.visibilityState === "hidden" || now - lastInteractionRef.current >= IDLE_AFTER_MS
      ? "idle"
      : "online";
    lastSentStateRef.current = state;
    userService
      .updatePresence({
        state,
        route: location.pathname,
        activeTaskTitle: state === "working" ? focusHintRef.current.title : "",
      })
      .catch(() => null);
  }, [location.pathname, userId]);

  return null;
}

export default PresenceReporter;

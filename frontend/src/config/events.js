export const APP_EVENTS = Object.freeze({
  TASKS_CHANGED: "app:tasks-changed",
  ROUTINES_CHANGED: "app:routines-changed",
  FOCUS_SETTINGS_CHANGED: "app:focus-settings-changed",
});

let hookEventSourceSeq = 0;

export function createEventSourceId(prefix = "hook") {
  hookEventSourceSeq += 1;
  return `${prefix}:${hookEventSourceSeq}`;
}

export function dispatchAppEvent(eventName, detail = undefined) {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") {
    return;
  }
  const event =
    typeof CustomEvent === "function"
      ? new CustomEvent(eventName, detail !== undefined ? { detail } : undefined)
      : { type: eventName, detail };
  window.dispatchEvent(event);
}

export function isSelfDispatchedEvent(event, sourceId) {
  return Boolean(sourceId && event?.detail?.source === sourceId);
}

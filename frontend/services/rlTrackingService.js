import { getUserScopedKey, registerTransientCacheCleaner } from "./userStateService.js";

class RLTrackingService {
  constructor() {
    this.events = [];
    this.sessionPrefix = "rl_session_";
    this.currentUserId = null;
  }

  setActiveUser(userId) {
    const normalized = userId ? String(userId) : null;
    if (this.currentUserId !== normalized) {
      this.events = [];
      this.currentUserId = normalized;
    }
  }

  clearTransientState() {
    this.events = [];
    this.currentUserId = null;
  }

  _getStorageKey(userId = this.currentUserId) {
    if (!userId) return null;
    return getUserScopedKey("rl_tracking_events", userId);
  }

  getStoredEvents(userId = this.currentUserId) {
    const storageKey = this._getStorageKey(userId);
    if (!storageKey || typeof localStorage === "undefined") return [];
    try {
      const parsed = JSON.parse(localStorage.getItem(storageKey) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  /**
   * Log an event locally (to be replaced with API calls when ML model is ready)
   * @param {string} eventType
   * @param {Object} payload
   */
  _logEvent(eventType, payload) {
    const event = {
      id: crypto.randomUUID(),
      type: eventType,
      userId: this.currentUserId,
      timestamp: new Date().toISOString(),
      payload,
    };

    this.events.push(event);
    if (this.events.length > 1000) this.events.shift();
    console.debug(`[RL Tracking] ${eventType}:`, payload);

    const storageKey = this._getStorageKey();
    if (!storageKey || typeof localStorage === "undefined") {
      return;
    }

    try {
      const storedEvents = JSON.parse(localStorage.getItem(storageKey) || "[]");
      storedEvents.push(event);
      // Keep only last 1000 events per user to prevent quota issues in localStorage
      if (storedEvents.length > 1000) storedEvents.shift();
      localStorage.setItem(storageKey, JSON.stringify(storedEvents));
    } catch (error) {
      console.error("[RL Tracking] Failed to persist event to localStorage", error);
    }
  }

  trackSessionStart(sessionData) {
    this._logEvent("SESSION_START", {
      sessionId: sessionData?.sessionId,
      sessionType: sessionData?.sessionType,
      plannedDuration: sessionData?.plannedDuration,
      timestamp: new Date().toISOString(),
    });
  }

  trackPauseEvent(sessionData, pauseEvent) {
    this._logEvent("SESSION_PAUSED", {
      sessionId: sessionData?.sessionId,
      pauseId: pauseEvent.id,
      durationSeconds: pauseEvent.duration,
      reason: pauseEvent.reason,
      startTime: pauseEvent.startTime,
      endTime: pauseEvent.endTime,
    });
  }

  trackSegmentComplete(sessionData, segmentIndex, duration) {
    this._logEvent("SEGMENT_COMPLETED", {
      sessionId: sessionData?.sessionId,
      segmentIndex,
      duration,
      timestamp: new Date().toISOString(),
    });
  }

  trackSessionEnd(sessionData, sessionStats, status) {
    this._logEvent("SESSION_END", {
      sessionId: sessionData?.sessionId,
      status, // 'completed' | 'skipped' | 'stopped'
      stats: sessionStats,
      timestamp: new Date().toISOString(),
    });
  }
}

export const rlTrackingService = new RLTrackingService();
registerTransientCacheCleaner(() => rlTrackingService.clearTransientState());

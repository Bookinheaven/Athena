import { buildRedisKey, getRedisClient } from "../infrastructure/redis/redisClient.js";
import { normalizeUserId } from "../repositories/userRepository.js";

export const ONLINE_THRESHOLD_MS = 2 * 60 * 1000; // 2 minutes
export const IDLE_THRESHOLD_MS = 10 * 60 * 1000; // 10 minutes
export const PRESENCE_TTL_SECONDS = 10 * 60; // 10 minutes
export const PRESENCE_SET_TTL_SECONDS = 24 * 60 * 60; // 24 hours
export const AUTH_TOUCH_THROTTLE_MS = 2 * 60 * 1000; // Update auth_sessions.lastActiveAt at most every 2 min

const VALID_REPORTED_STATES = new Set(["online", "idle", "working"]);

const ALLOWED_ROUTE_LABELS = new Map([
  ["/dashboard", "Today"],
  ["/planner", "Planner"],
  ["/focus-page", "Focus"],
  ["/sessions", "History"],
  ["/profile", "Profile"],
  ["/settings", "Settings"],
  ["/admin/dashboard", "Admin"],
]);

/**
 * Normalizes a reported client route into a safe coarse path and human label.
 * Never persists query strings, tokens, or arbitrary dynamic IDs.
 */
export function sanitizePresenceRoute(rawRoute = "") {
  if (typeof rawRoute !== "string") return { route: "", routeLabel: "" };
  const cleaned = rawRoute.split("?")[0].split("#")[0].trim().toLowerCase();
  if (!cleaned) return { route: "", routeLabel: "" };
  if (cleaned.startsWith("/settings")) {
    return { route: "/settings", routeLabel: "Settings" };
  }
  if (cleaned.startsWith("/admin")) {
    return { route: "/admin/dashboard", routeLabel: "Admin" };
  }
  const label = ALLOWED_ROUTE_LABELS.get(cleaned);
  if (!label) return { route: "", routeLabel: "" };
  return { route: cleaned, routeLabel: label };
}

/**
 * Pure classification function combining live heartbeat, active focus session,
 * and durable lastLogin/lastActive timestamps into one of:
 *   "working" | "online" | "idle" | "offline"
 */
export function computePresenceStatus({
  heartbeat = null,
  hasActiveFocusSession = false,
  lastAuthActiveAt = null,
  nowMs = Date.now(),
} = {}) {
  const hbAt = heartbeat?.lastHeartbeatAt ? Number(heartbeat.lastHeartbeatAt) : 0;
  const ageMs = hbAt > 0 ? Math.max(0, nowMs - hbAt) : Infinity;

  if (hbAt > 0 && ageMs <= IDLE_THRESHOLD_MS) {
    if (hasActiveFocusSession || heartbeat.state === "working") {
      return "working";
    }
    if (heartbeat.state === "idle" || ageMs > ONLINE_THRESHOLD_MS) {
      return "idle";
    }
    return "online";
  }

  // Fallback when Redis heartbeat is missing/expired: active DB focus session still signals working
  if (hasActiveFocusSession) {
    return "working";
  }

  // Recent durable auth activity within idle window gives a gentle idle hint
  if (lastAuthActiveAt) {
    const authMs = new Date(lastAuthActiveAt).getTime();
    if (Number.isFinite(authMs) && nowMs - authMs >= 0 && nowMs - authMs <= IDLE_THRESHOLD_MS) {
      return nowMs - authMs <= ONLINE_THRESHOLD_MS ? "online" : "idle";
    }
  }

  return "offline";
}

function presenceKey(userId) {
  return buildRedisKey(["presence", "user", userId]);
}

function presenceSetKey() {
  return buildRedisKey(["presence", "users"]);
}

export class PresenceService {
  constructor(deps = {}) {
    this.getRedis = deps.getRedis || getRedisClient;
    this.nowFn = deps.nowFn || Date.now;
    this._lastAuthTouch = new Map();
  }

  _sanitizeRecord({
    userId,
    sessionId = null,
    state = "online",
    route = "",
    clientType = "web",
    deviceLabel = "",
    activeTaskTitle = "",
  }) {
    const nowMs = this.nowFn();
    const safeState = VALID_REPORTED_STATES.has(state) ? state : "online";
    const { route: safeRoute, routeLabel } = sanitizePresenceRoute(route);
    const cleanTitle =
      typeof activeTaskTitle === "string"
        ? activeTaskTitle.replace(/\s+/g, " ").trim().slice(0, 120)
        : "";
    const cleanDevice =
      typeof deviceLabel === "string" ? deviceLabel.trim().slice(0, 100) : "";

    return {
      userId,
      sessionId: sessionId ? String(sessionId) : null,
      state: safeState,
      route: safeRoute,
      routeLabel,
      clientType: clientType === "electron" ? "electron" : "web",
      deviceLabel: cleanDevice,
      activeTaskTitle: cleanTitle,
      lastHeartbeatAt: nowMs,
    };
  }

  async recordHeartbeat(payload = {}) {
    const userId = normalizeUserId(payload.userId);
    if (!userId) return null;

    const record = this._sanitizeRecord({ ...payload, userId });

    try {
      const redis = this.getRedis();
      const key = presenceKey(userId);
      const setKey = presenceSetKey();
      await Promise.all([
        redis.set(key, JSON.stringify(record), { ex: PRESENCE_TTL_SECONDS }),
        redis.sadd(setKey, userId),
        redis.expire(setKey, PRESENCE_SET_TTL_SECONDS),
      ]);
    } catch (err) {
      // Presence is best-effort telemetry and must never break user API requests
      console.warn("[PresenceService] Failed to record heartbeat:", err?.message);
    }

    return record;
  }

  shouldTouchAuthSession(sessionId, nowMs = this.nowFn()) {
    if (!sessionId) return false;
    if (this._lastAuthTouch.has(sessionId)) {
      const prev = this._lastAuthTouch.get(sessionId);
      if (nowMs - prev < AUTH_TOUCH_THROTTLE_MS) {
        return false;
      }
    }
    this._lastAuthTouch.set(sessionId, nowMs);
    if (this._lastAuthTouch.size > 5000) {
      const cutoff = nowMs - AUTH_TOUCH_THROTTLE_MS * 2;
      for (const [sid, ts] of this._lastAuthTouch.entries()) {
        if (ts < cutoff) this._lastAuthTouch.delete(sid);
      }
    }
    return true;
  }

  async markOnline({ userId, sessionId = null, clientType = "web", deviceLabel = "" } = {}) {
    return this.recordHeartbeat({
      userId,
      sessionId,
      state: "online",
      route: "/dashboard",
      clientType,
      deviceLabel,
    });
  }

  async markOffline(userId) {
    const cleanUserId = normalizeUserId(userId);
    if (!cleanUserId) return;
    try {
      const redis = this.getRedis();
      await Promise.all([
        redis.del(presenceKey(cleanUserId)),
        redis.srem(presenceSetKey(), cleanUserId),
      ]);
    } catch (err) {
      console.warn("[PresenceService] Failed to clear presence:", err?.message);
    }
  }

  async getAllHeartbeats(userIds = []) {
    const map = new Map();
    const cleanIds = Array.from(new Set(userIds.map(normalizeUserId).filter(Boolean)));

    try {
      const redis = this.getRedis();
      const targetIds = cleanIds.length > 0 ? cleanIds : await redis.smembers(presenceSetKey());
      if (!targetIds || targetIds.length === 0) return map;

      const entries = await Promise.all(
        targetIds.map(async (uid) => {
          const raw = await redis.get(presenceKey(uid));
          return [uid, raw];
        })
      );

      const staleIds = [];
      for (const [uid, raw] of entries) {
        if (!raw) {
          staleIds.push(uid);
          continue;
        }
        try {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") {
            map.set(uid, parsed);
          }
        } catch {
          staleIds.push(uid);
        }
      }

      if (staleIds.length > 0 && cleanIds.length === 0) {
        redis.srem(presenceSetKey(), ...staleIds).catch(() => null);
      }
    } catch (err) {
      console.warn("[PresenceService] Failed to read heartbeats:", err?.message);
    }

    return map;
  }
}

export const presenceService = new PresenceService();
export default presenceService;

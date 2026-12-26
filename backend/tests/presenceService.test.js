import { describe, it } from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";

const {
  ONLINE_THRESHOLD_MS,
  IDLE_THRESHOLD_MS,
  sanitizePresenceRoute,
  computePresenceStatus,
  PresenceService,
} = await import("../services/presenceService.js");

describe("PresenceService", () => {
  it("sanitizes client routes into coarse paths and labels without query strings", () => {
    assert.deepEqual(sanitizePresenceRoute("/planner?tab=tasks#123"), {
      route: "/planner",
      routeLabel: "Planner",
    });
    assert.deepEqual(sanitizePresenceRoute("/settings/appearance"), {
      route: "/settings",
      routeLabel: "Settings",
    });
    assert.deepEqual(sanitizePresenceRoute("/admin/dashboard"), {
      route: "/admin/dashboard",
      routeLabel: "Admin",
    });
    assert.deepEqual(sanitizePresenceRoute("/unknown/secret/123"), {
      route: "",
      routeLabel: "",
    });
  });

  it("classifies working, online, idle, and offline states accurately", () => {
    const nowMs = 1_700_000_000_000;

    assert.equal(
      computePresenceStatus({
        heartbeat: { state: "online", lastHeartbeatAt: nowMs - 30_000 },
        hasActiveFocusSession: true,
        nowMs,
      }),
      "working"
    );

    assert.equal(
      computePresenceStatus({
        heartbeat: { state: "working", lastHeartbeatAt: nowMs - 30_000 },
        hasActiveFocusSession: false,
        nowMs,
      }),
      "working"
    );

    assert.equal(
      computePresenceStatus({
        heartbeat: { state: "online", lastHeartbeatAt: nowMs - 30_000 },
        hasActiveFocusSession: false,
        nowMs,
      }),
      "online"
    );

    assert.equal(
      computePresenceStatus({
        heartbeat: { state: "idle", lastHeartbeatAt: nowMs - 15_000 },
        hasActiveFocusSession: false,
        nowMs,
      }),
      "idle"
    );

    assert.equal(
      computePresenceStatus({
        heartbeat: { state: "online", lastHeartbeatAt: nowMs - ONLINE_THRESHOLD_MS - 10_000 },
        hasActiveFocusSession: false,
        nowMs,
      }),
      "idle"
    );

    assert.equal(
      computePresenceStatus({
        heartbeat: { state: "online", lastHeartbeatAt: nowMs - IDLE_THRESHOLD_MS - 10_000 },
        hasActiveFocusSession: false,
        nowMs,
      }),
      "offline"
    );

    // Fallback: DB active focus session without Redis heartbeat still shows working
    assert.equal(
      computePresenceStatus({
        heartbeat: null,
        hasActiveFocusSession: true,
        nowMs,
      }),
      "working"
    );

    // Fallback: recent auth session activity keeps user online/idle cleanly
    assert.equal(
      computePresenceStatus({
        heartbeat: null,
        hasActiveFocusSession: false,
        lastAuthActiveAt: new Date(nowMs - 60_000).toISOString(),
        nowMs,
      }),
      "online"
    );
  });

  it("records, reads, and clears heartbeats using Redis adapter", async () => {
    const store = new Map();
    const sets = new Map();
    const fakeRedis = {
      async set(key, val) {
        store.set(key, val);
      },
      async get(key) {
        return store.get(key) ?? null;
      },
      async del(key) {
        store.delete(key);
      },
      async sadd(key, member) {
        if (!sets.has(key)) sets.set(key, new Set());
        sets.get(key).add(member);
      },
      async srem(key, ...members) {
        const s = sets.get(key);
        if (!s) return;
        for (const m of members) s.delete(m);
      },
      async smembers(key) {
        return Array.from(sets.get(key) || []);
      },
      async expire() {
        return 1;
      },
    };

    const nowMs = 1_700_000_000_000;
    const svc = new PresenceService({
      getRedis: () => fakeRedis,
      nowFn: () => nowMs,
    });

    const uid = "11111111-1111-4111-8111-111111111111";
    const recorded = await svc.recordHeartbeat({
      userId: uid,
      sessionId: "22222222-2222-4222-8222-222222222222",
      state: "working",
      route: "/focus-page?foo=bar",
      clientType: "electron",
      deviceLabel: "Desktop Client on Linux",
      activeTaskTitle: "Deep work on Athena",
    });

    assert.equal(recorded.state, "working");
    assert.equal(recorded.route, "/focus-page");
    assert.equal(recorded.routeLabel, "Focus");

    const heartbeats = await svc.getAllHeartbeats([uid]);
    assert.equal(heartbeats.size, 1);
    assert.equal(heartbeats.get(uid).activeTaskTitle, "Deep work on Athena");

    await svc.markOffline(uid);
    const afterLogout = await svc.getAllHeartbeats([uid]);
    assert.equal(afterLogout.size, 0);
  });

  it("throttles auth session lastActiveAt touches per sessionId", () => {
    const svc = new PresenceService({ nowFn: () => 1_700_000_000_000 });
    assert.equal(svc.shouldTouchAuthSession("sid-1", 100_000), true);
    assert.equal(svc.shouldTouchAuthSession("sid-1", 130_000), false);
    assert.equal(svc.shouldTouchAuthSession("sid-1", 250_000), true);
  });
});

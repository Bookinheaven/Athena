import { describe, it } from "node:test";
import assert from "node:assert/strict";

process.env.NODE_ENV = "test";

const dbModule = await import("../db/index.js");
const sessionRepository = (await import("../repositories/sessionRepository.js")).default;
const SessionService = (await import("../services/sessionService.js")).default;

const USER_ID = "11111111-1111-4111-8111-111111111111";

describe("Session Concurrency & Single-Active Invariant", () => {
  it("acquires transaction-level pg_advisory_xact_lock and excludes current client_session_id when abandoning older active sessions", async () => {
    const pool = dbModule.getPgPool();
    const origConnect = pool.connect;
    const db = dbModule.getDrizzleDb();
    const origSelect = db.select;

    const executedQueries = [];
    let released = false;

    const fakeSessionRow = {
      id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      clientSessionId: "client-sess-1",
      client_session_id: "client-sess-1",
      userId: USER_ID,
      user_id: USER_ID,
      title: "Focus Work",
      sessionType: "quick",
      status: "active",
      plannedDurationSeconds: 1500,
      durationSeconds: 0,
      totalFocusMinutes: 0,
      totalBreakMinutes: 0,
      startedAt: new Date(),
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    pool.connect = async () => ({
      async query(sql, params) {
        executedQueries.push({ sql: String(sql), params });
        if (String(sql).includes("SELECT * FROM sessions WHERE user_id = $1 AND client_session_id = $2")) {
          return { rows: [] };
        }
        if (String(sql).includes("INSERT INTO sessions")) {
          return { rows: [fakeSessionRow] };
        }
        return { rows: [] };
      },
      release() {
        released = true;
      },
    });

    // Stub hydrateSession child selects
    db.select = () => ({
      from: () => ({
        where: () => ({
          orderBy: async () => [],
          limit: async () => [],
        }),
      }),
    });

    try {
      const result = await sessionRepository.create(USER_ID, {
        sessionId: "client-sess-1",
        title: "Focus Work",
        sessionSegments: [{ type: "focus", totalDuration: 1500 }],
      });

      assert.equal(released, true);
      assert.equal(result.sessionId, "client-sess-1");

      const beginIdx = executedQueries.findIndex((q) => q.sql === "BEGIN");
      const lockIdx = executedQueries.findIndex((q) => q.sql.includes("pg_advisory_xact_lock"));
      const abandonIdx = executedQueries.findIndex((q) => q.sql.includes("UPDATE sessions"));
      const insertIdx = executedQueries.findIndex((q) => q.sql.includes("INSERT INTO sessions"));
      const commitIdx = executedQueries.findIndex((q) => q.sql === "COMMIT");

      assert.ok(beginIdx >= 0);
      assert.ok(lockIdx > beginIdx, "advisory lock must execute inside transaction");
      assert.ok(abandonIdx > lockIdx, "abandoning old active sessions must happen after advisory lock");
      assert.ok(
        executedQueries[abandonIdx].sql.includes("client_session_id != $2"),
        "abandon UPDATE must exclude current client_session_id"
      );
      assert.ok(insertIdx > abandonIdx);
      assert.ok(commitIdx > insertIdx);
    } finally {
      pool.connect = origConnect;
      db.select = origSelect;
      await dbModule.closePgPool();
    }
  });

  it("returns an already-active retried session idempotently without abandoning it", async () => {
    const pool = dbModule.getPgPool();
    const origConnect = pool.connect;
    const db = dbModule.getDrizzleDb();
    const origSelect = db.select;

    const executedQueries = [];
    const activeRow = {
      id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      client_session_id: "client-sess-dup",
      user_id: USER_ID,
      title: "Existing Session",
      status: "active",
      started_at: new Date(),
      created_at: new Date(),
      updated_at: new Date(),
    };

    pool.connect = async () => ({
      async query(sql, params) {
        executedQueries.push({ sql: String(sql), params });
        if (String(sql).includes("SELECT * FROM sessions WHERE user_id = $1 AND client_session_id = $2")) {
          return { rows: [activeRow] };
        }
        return { rows: [] };
      },
      release() {},
    });

    db.select = () => ({
      from: () => ({
        where: () => ({
          orderBy: async () => [],
          limit: async () => [],
        }),
      }),
    });

    try {
      const result = await sessionRepository.create(USER_ID, {
        sessionId: "client-sess-dup",
        title: "Existing Session",
        sessionSegments: [{ type: "focus", totalDuration: 1500 }],
      });

      assert.equal(result.sessionId, "client-sess-dup");
      assert.equal(
        executedQueries.some((q) => q.sql.includes("UPDATE sessions")),
        false,
        "idempotent retry must not abandon the active session"
      );
      assert.equal(
        executedQueries.some((q) => q.sql === "COMMIT"),
        true
      );
    } finally {
      pool.connect = origConnect;
      db.select = origSelect;
      await dbModule.closePgPool();
    }
  });

  it("serializes concurrent SessionService.start calls through repository without in-memory lock deadlock", async () => {
    const origGetSession = SessionService.getSession;
    const origCreate = sessionRepository.create;

    let inFlight = 0;
    let maxInFlight = 0;
    let activeId = null;

    // Simulate DB-level advisory lock serialization
    let lockChain = Promise.resolve();

    SessionService.getSession = async () => null;
    sessionRepository.create = async (_userId, payload) => {
      const prev = lockChain;
      let release;
      lockChain = new Promise((r) => {
        release = r;
      });
      await prev;

      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 15));
      activeId = payload.sessionId;
      inFlight--;
      release();

      return { sessionId: payload.sessionId, status: "active" };
    };

    try {
      const [r1, r2] = await Promise.all([
        SessionService.start(USER_ID, {
          sessionId: "sess-a",
          sessionSegments: [{ type: "focus", totalDuration: 1500 }],
        }),
        SessionService.start(USER_ID, {
          sessionId: "sess-b",
          sessionSegments: [{ type: "focus", totalDuration: 1500 }],
        }),
      ]);

      assert.equal(maxInFlight, 1);
      assert.equal(r1.sessionId, "sess-a");
      assert.equal(r2.sessionId, "sess-b");
      assert.equal(activeId, "sess-b");
    } finally {
      SessionService.getSession = origGetSession;
      sessionRepository.create = origCreate;
    }
  });
});

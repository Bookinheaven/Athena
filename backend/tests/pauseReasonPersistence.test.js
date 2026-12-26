import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import pg from "pg";
import { migrate } from "drizzle-orm/node-postgres/migrator";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

const scratchDbName = `app_b31_pause_test_${Date.now()}`;
const baseUrlObj = new URL(
  process.env.DIRECT_URL?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    "postgresql://postgres:postgres@localhost:5433/app_dev"
);
const adminUrlObj = new URL(baseUrlObj.toString());
adminUrlObj.pathname = "/postgres";
const scratchUrlObj = new URL(baseUrlObj.toString());
scratchUrlObj.pathname = `/${scratchDbName}`;
const scratchDbUrl = scratchUrlObj.toString();

const bootstrapAdminPool = new pg.Pool({
  connectionString: adminUrlObj.toString(),
  max: 1,
  connectionTimeoutMillis: 5000,
});
await bootstrapAdminPool.query(`CREATE DATABASE "${scratchDbName}"`);

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = scratchDbUrl;
process.env.DIRECT_URL = scratchDbUrl;
process.env.OTP_HMAC_SECRET =
  process.env.OTP_HMAC_SECRET || crypto.randomBytes(32).toString("base64url");
process.env.SESSION_HMAC_SECRET =
  process.env.SESSION_HMAC_SECRET || crypto.randomBytes(32).toString("base64url");
process.env.REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";

const dbModule = await import("../db/index.js");
const { default: sessionRepository } = await import("../repositories/sessionRepository.js");
const { default: userRepository } = await import("../repositories/userRepository.js");

describe("Batch 3.1 — Backend Pause Reason Upsert & Session History Persistence", () => {
  let db;
  let user;

  before(async () => {
    db = dbModule.getDrizzleDb();
    await migrate(db, { migrationsFolder: path.resolve(__dirname, "../db/migrations") });

    user = await userRepository.create({
      username: "pause_reason_user",
      email: "pause_reason@example.com",
      password: "StrongPassword1!",
      fullName: "Pause Reason User",
      isEmailVerified: true,
    });
  });

  after(async () => {
    await dbModule.closePgPool();
    await bootstrapAdminPool.query(
      `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
      [scratchDbName]
    );
    await bootstrapAdminPool.query(`DROP DATABASE IF EXISTS "${scratchDbName}"`);
    await bootstrapAdminPool.end();
  });

  it("updates existing client_pause_id reason on PostgreSQL conflict, protects specific reasons from Manual Pause fallback, preserves pause fields, and hydrates in session history", async () => {
    const clientSessionId = "sess-pause-reason-1";
    const startIso = "2026-12-16T09:00:00.000Z";
    const pauseStartIso = "2026-12-16T09:05:00.000Z";
    const pauseEndIso = "2026-12-16T09:07:30.000Z";

    // 1. Start session
    const created = await sessionRepository.create(user.id, {
      sessionId: clientSessionId,
      title: "Pause Reason Integration Test",
      plannedDuration: 1500,
      sessionType: "quick",
      sessionSegments: [{ type: "focus", totalDuration: 1500, duration: 0, startedAt: startIso }],
      pauseEvents: [],
    });
    assert.ok(created);
    assert.equal(created.pauseEvents.length, 0);

    // 2. Initial pause event recorded with default 'Manual Pause'
    const { session: afterInitialPause } = await sessionRepository.update(
      user.id,
      clientSessionId,
      {
        segment: { segmentIndex: 0, duration: 300 },
        pauseEvents: [
          {
            id: "p_1734339900000",
            startTime: pauseStartIso,
            endTime: null,
            duration: 0,
            reason: "Manual Pause",
          },
        ],
      }
    );
    assert.equal(afterInitialPause.pauseEvents.length, 1);
    assert.equal(afterInitialPause.pauseEvents[0].clientPauseId, "p_1734339900000");
    assert.equal(afterInitialPause.pauseEvents[0].reason, "Manual Pause");
    assert.equal(afterInitialPause.pauseEvents[0].endTime, null);
    assert.equal(afterInitialPause.pauseEvents[0].duration, 0);

    // 3. Same client_pause_id is updated with user-selected reason ('Meeting')
    const { session: afterReasonUpdate } = await sessionRepository.update(
      user.id,
      clientSessionId,
      {
        pauseEvents: [
          {
            id: "p_1734339900000",
            startTime: pauseStartIso,
            endTime: null,
            duration: 0,
            reason: "Meeting",
          },
        ],
      }
    );
    assert.equal(afterReasonUpdate.pauseEvents.length, 1);
    assert.equal(afterReasonUpdate.pauseEvents[0].reason, "Meeting");

    // 4. Subsequent update to a new specific reason ('Emergency') overwrites 'Meeting' cleanly
    const { session: afterSecondReason } = await sessionRepository.update(
      user.id,
      clientSessionId,
      {
        pauseEvents: [
          {
            id: "p_1734339900000",
            startTime: pauseStartIso,
            endTime: null,
            duration: 0,
            reason: "Emergency",
          },
        ],
      }
    );
    assert.equal(afterSecondReason.pauseEvents[0].reason, "Emergency");

    // 5. Stale/default 'Manual Pause' on checkpoint/resume MUST NOT erase specific reason,
    // while closing endTime & duration
    const afterCheckpoint = await sessionRepository.checkpoint(user.id, clientSessionId, {
      checkpointRevision: 1,
      duration: 300,
      pauseEvents: [
        {
          id: "p_1734339900000",
          startTime: pauseStartIso,
          endTime: null,
          duration: 0,
          reason: "Manual Pause",
        },
      ],
    });
    assert.equal(afterCheckpoint.pauseEvents[0].reason, "Emergency");

    const { session: afterResume } = await sessionRepository.update(user.id, clientSessionId, {
      pauseEvents: [
        {
          id: "p_1734339900000",
          startTime: pauseStartIso,
          endTime: pauseEndIso,
          duration: 150,
          reason: "Manual Pause",
        },
      ],
    });
    assert.equal(afterResume.pauseEvents.length, 1);
    assert.equal(afterResume.pauseEvents[0].reason, "Emergency");
    assert.equal(
      new Date(afterResume.pauseEvents[0].endTime).toISOString(),
      pauseEndIso
    );
    assert.equal(afterResume.pauseEvents[0].duration, 150);
    assert.equal(
      new Date(afterResume.pauseEvents[0].startTime).toISOString(),
      pauseStartIso
    );

    // 6. Complete session + add a legacy-shaped pause event without clientPauseId/reason for backward-compat check
    const { session: completed } = await sessionRepository.update(user.id, clientSessionId, {
      status: "completed",
      sessionSegments: [
        {
          segmentIndex: 0,
          type: "focus",
          duration: 1500,
          totalDuration: 1500,
          startedAt: startIso,
          completedAt: "2026-12-16T09:27:30.000Z",
        },
      ],
      pauseEvents: [
        ...afterResume.pauseEvents,
        {
          // legacy shape omitting id/clientPauseId and reason
          startTime: "2026-12-16T09:15:00.000Z",
          endTime: "2026-12-16T09:16:00.000Z",
          duration: 60,
        },
      ],
      sessionStats: {
        pauseCount: 2,
        totalPauseDuration: 210,
        focusSegmentsCompleted: 1,
        breakSegmentsCompleted: 0,
        interruptions: 0,
      },
    });
    assert.equal(completed.status, "completed");

    // Session history returns the updated reason and legacy-compatible record
    const history = await sessionRepository.findHistory(user.id, { page: 1, limit: 10 });
    assert.equal(history.sessions.length, 1);
    const histSession = history.sessions[0];
    assert.equal(histSession.pauseEvents.length, 2);
    const updatedPause = histSession.pauseEvents.find(
      (p) => p.clientPauseId === "p_1734339900000"
    );
    const legacyPause = histSession.pauseEvents.find((p) => p.clientPauseId === "p_1");
    assert.equal(updatedPause.reason, "Emergency");
    assert.equal(updatedPause.duration, 150);
    assert.equal(new Date(updatedPause.endTime).toISOString(), pauseEndIso);
    assert.equal(legacyPause.reason, "Manual Pause");
    assert.equal(legacyPause.duration, 60);
  });
});

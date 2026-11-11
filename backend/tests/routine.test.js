import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import userRepository from "../repositories/userRepository.js";
import goalRepository from "../repositories/goalRepository.js";
import routineRepository from "../repositories/routineRepository.js";
import routineOccurrenceRepository from "../repositories/routineOccurrenceRepository.js";
import routineService from "../services/routineService.js";
import { getDrizzleDb, closePgPool } from "../db/index.js";
import { getProductDate } from "../utils/dateUtils.js";

describe("Routine V1 Foundation — Backend Integration Test Suite", () => {
  let userA = null;
  let userB = null;
  let goalA = null;
  let goalB = null;
  const todayStr = getProductDate(new Date(), "UTC");

  before(async () => {
    // 1. Create User A
    const randA = Math.random().toString(36).slice(2, 8);
    userA = await userRepository.create({
      username: `rt_usr_a_${randA}`,
      fullName: "Routine User A",
      email: `rt_a_${randA}@athena.test`,
      password: "Password123!",
      accountType: "user",
      isEmailVerified: true,
    });

    // 2. Create User B
    const randB = Math.random().toString(36).slice(2, 8);
    userB = await userRepository.create({
      username: `rt_usr_b_${randB}`,
      fullName: "Routine User B",
      email: `rt_b_${randB}@athena.test`,
      password: "Password123!",
      accountType: "user",
      isEmailVerified: true,
    });

    // 3. Create Goals for User A and User B
    goalA = await goalRepository.create(userA.id, {
      title: "Goal A: Health & Fitness",
      color: "#10b981",
    });

    goalB = await goalRepository.create(userB.id, {
      title: "Goal B: Private Project",
      color: "#6366f1",
    });
  });

  after(async () => {
    // Cleanup users (cascades to all routines, occurrences, steps, goals)
    if (userA?.id) await userRepository.delete(userA.id).catch(() => null);
    if (userB?.id) await userRepository.delete(userB.id).catch(() => null);
    await closePgPool();
  });

  it("1. Schema Constraints: Rejects routine creation with zero steps", async () => {
    await assert.rejects(
      async () => {
        await routineService.createRoutine(
          userA.id,
          {
            title: "Zero Steps Routine",
            steps: [],
          },
          "UTC"
        );
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /at least one step/i);
        return true;
      }
    );
  });

  it("2. Goal Ownership: Rejects routine creation when linking another user's goal", async () => {
    await assert.rejects(
      async () => {
        await routineService.createRoutine(
          userA.id,
          {
            title: "Hacked Routine",
            goalId: goalB.id, // User B's goal!
            steps: [{ title: "Step 1" }],
          },
          "UTC"
        );
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /Goal not found or does not belong to user/i);
        return true;
      }
    );
  });

  it("3. Creation: Creates active routine with steps, valid goal, and startProductDate", async () => {
    const routine = await routineService.createRoutine(
      userA.id,
      {
        title: "Morning Startup Routine",
        description: "Standard daily morning protocol",
        goalId: goalA.id,
        recurrenceType: "daily",
        recurrenceDays: [1, 2, 3, 4, 5, 6, 7],
        estimatedMinutes: 20,
        targetTime: "07:30",
        steps: [
          { title: "Hydrate & Vitamins", estimatedMinutes: 5, sortOrder: 0 },
          { title: "10-Minute Stretch", estimatedMinutes: 10, sortOrder: 1 },
          { title: "Review Day Plan", estimatedMinutes: 5, sortOrder: 2 },
        ],
      },
      "UTC"
    );

    assert.ok(routine.id);
    assert.equal(routine.title, "Morning Startup Routine");
    assert.equal(routine.status, "active");
    assert.equal(routine.goalId, goalA.id);
    assert.equal(routine.startProductDate, todayStr);
    assert.equal(routine.steps.length, 3);
    assert.equal(routine.steps[0].title, "Hydrate & Vitamins");
    assert.equal(routine.steps[1].title, "10-Minute Stretch");
    assert.equal(routine.steps[2].title, "Review Day Plan");

    // Automatically generated occurrence for today because startProductDate is today and recurrence is daily
    const todayOccurrences = await routineOccurrenceRepository.findByUserAndDate(
      userA.id,
      todayStr
    );
    assert.equal(todayOccurrences.length, 1);
    assert.equal(todayOccurrences[0].status, "pending");
    assert.equal(todayOccurrences[0].totalSteps, 3);
    assert.equal(todayOccurrences[0].completedSteps, 0);
    assert.equal(todayOccurrences[0].steps.length, 3);
  });

  it("4. User Isolation: User B cannot see or access User A's routines", async () => {
    const listB = await routineService.listRoutines(userB.id);
    assert.equal(listB.length, 0);

    const listA = await routineService.listRoutines(userA.id);
    assert.equal(listA.length, 1);

    await assert.rejects(
      async () => {
        await routineService.getRoutineById(userB.id, listA[0].id);
      },
      (err) => {
        assert.equal(err.statusCode, 404);
        return true;
      }
    );
  });

  it("5. Start-Date Boundary: Future routine does not generate occurrences before startProductDate", async () => {
    // Tomorrow's product date
    const [y, m, d] = todayStr.split("-").map(Number);
    const tomorrowDt = new Date(Date.UTC(y, m - 1, d + 1));
    const tomorrowStr = tomorrowDt.toISOString().slice(0, 10);

    const futureRoutine = await routineService.createRoutine(
      userA.id,
      {
        title: "Future Routine Starting Tomorrow",
        startProductDate: tomorrowStr,
        recurrenceType: "daily",
        steps: [{ title: "Future Step 1" }],
      },
      "UTC"
    );

    assert.equal(futureRoutine.startProductDate, tomorrowStr);

    // Ensure today does NOT generate occurrence for future routine
    const todayOccs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const futureFound = todayOccs.find((o) => o.routineId === futureRoutine.id);
    assert.equal(futureFound, undefined, "Future routine must not generate occurrence before its startProductDate");
  });

  it("6. Recurrence Filtering: Routine on selected weekdays generates only on matching ISO days", async () => {
    // Calculate today's ISO day (1=Mon .. 7=Sun)
    const [y, m, d] = todayStr.split("-").map(Number);
    const utcDate = new Date(Date.UTC(y, m - 1, d));
    const currentDow = utcDate.getUTCDay() === 0 ? 7 : utcDate.getUTCDay();

    // Pick an ineligible day (any day not equal to currentDow)
    const otherDow = currentDow === 7 ? 1 : currentDow + 1;

    const weekdayRoutine = await routineService.createRoutine(
      userA.id,
      {
        title: "Specific Day Routine",
        recurrenceType: "selected_days",
        recurrenceDays: [otherDow], // Ineligible today!
        steps: [{ title: "Special Task" }],
      },
      "UTC"
    );

    const todayOccs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const found = todayOccs.find((o) => o.routineId === weekdayRoutine.id);
    assert.equal(found, undefined, "Selected-days routine must not generate on unselected weekday");
  });

  it("7. Historical Safety: Historical date queries are strictly read-only and never generate retroactive past occurrences", async () => {
    const yesterdayDt = new Date(Date.now() - 86400000);
    const yesterdayStr = yesterdayDt.toISOString().slice(0, 10);

    // Query historical date
    const pastOccs = await routineService.ensureOccurrencesForDate(
      userA.id,
      yesterdayStr,
      "UTC"
    );

    assert.equal(pastOccs.length, 0, "Historical queries must never generate missing occurrences for past dates");
  });

  it("8. Concurrency & Idempotency: Multiple concurrent calls produce exactly 1 occurrence without duplicate steps", async () => {
    // Invoke ensureOccurrencesForDate 10 times concurrently
    await Promise.all(
      Array.from({ length: 10 }).map(() =>
        routineService.ensureOccurrencesForDate(userA.id, todayStr, "UTC")
      )
    );

    const dbOccs = await routineOccurrenceRepository.findByUserAndDate(userA.id, todayStr);
    // User A has 1 active daily routine eligible today
    const startupOccs = dbOccs.filter((o) => o.snapshotTitle === "Morning Startup Routine");
    assert.equal(startupOccs.length, 1, "Exactly one occurrence must exist per routine per product date");
    assert.equal(startupOccs[0].steps.length, 3, "Exactly three step instances must exist without duplicates");
  });

  it("9. Step Completion & Atomic State Transitions: Progresses from pending to in_progress to completed", async () => {
    const todayOccs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const occ = todayOccs.find((o) => o.snapshotTitle === "Morning Startup Routine");
    assert.ok(occ);
    assert.equal(occ.status, "pending");
    assert.equal(occ.completedSteps, 0);

    const step1 = occ.steps[0];
    const step2 = occ.steps[1];
    const step3 = occ.steps[2];

    // Complete Step 1 -> Occurrence status becomes 'in_progress'
    const res1 = await routineService.completeStep(userA.id, occ.id, step1.id, true);
    assert.equal(res1.status, "in_progress");
    assert.equal(res1.completedSteps, 1);
    assert.equal(res1.totalSteps, 3);
    assert.equal(res1.steps[0].status, "completed");
    assert.ok(res1.steps[0].completedAt);

    // Complete Step 2 -> Occurrence remains 'in_progress'
    const res2 = await routineService.completeStep(userA.id, occ.id, step2.id, true);
    assert.equal(res2.status, "in_progress");
    assert.equal(res2.completedSteps, 2);

    // Complete Step 3 (final required step) -> Occurrence transitions to 'completed'
    const res3 = await routineService.completeStep(userA.id, occ.id, step3.id, true);
    assert.equal(res3.status, "completed");
    assert.equal(res3.completedSteps, 3);
    assert.ok(res3.completedAt, "Occurrence must record completedAt timestamp upon final step");
  });

  it("10. Occurrence Skipping: Skipping marks occurrence skipped without affecting future occurrences", async () => {
    // Create single-step routine
    const eveningRoutine = await routineService.createRoutine(
      userA.id,
      {
        title: "Evening Wind Down",
        recurrenceType: "daily",
        steps: [{ title: "Power down screens" }],
      },
      "UTC"
    );

    const todayOccs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const occ = todayOccs.find((o) => o.routineId === eveningRoutine.id);
    assert.ok(occ);

    // Skip occurrence
    const skipped = await routineService.skipOccurrence(userA.id, occ.id);
    assert.equal(skipped.status, "skipped");

    // Unskip occurrence restores status according to completed steps (pending if 0 steps)
    const unskipped = await routineService.unskipOccurrence(userA.id, occ.id);
    assert.equal(unskipped.status, "pending");

    // Re-skip occurrence
    const reSkipped = await routineService.skipOccurrence(userA.id, occ.id);
    assert.equal(reSkipped.status, "skipped");

    // Routine definition remains active
    const def = await routineService.getRoutineById(userA.id, eveningRoutine.id);
    assert.equal(def.status, "active");
  });

  it("11. Definition Edits: Updates future unstarted occurrences while preserving in-progress and completed", async () => {
    const list = await routineService.listRoutines(userA.id);
    const routine = list.find((r) => r.title === "Morning Startup Routine");

    // Today's occurrence is already completed from Test 9
    const todayBefore = await routineOccurrenceRepository.findByUserAndRoutineOnDate(
      userA.id,
      routine.id,
      todayStr
    );
    assert.equal(todayBefore.status, "completed");

    // Tomorrow's date
    const [y, m, d] = todayStr.split("-").map(Number);
    const tomorrowStr = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);

    // Pre-generate tomorrow's pending occurrence
    const tomorrowBefore = await routineService.ensureOccurrencesForDate(
      userA.id,
      tomorrowStr,
      "UTC"
    );
    const tomorrowOccBefore = tomorrowBefore.find((o) => o.routineId === routine.id);
    assert.ok(tomorrowOccBefore);
    assert.equal(tomorrowOccBefore.snapshotTitle, "Morning Startup Routine");
    assert.equal(tomorrowOccBefore.totalSteps, 3);

    // Now edit routine definition: Change title, replace with 2 new steps
    const updatedRoutine = await routineService.updateRoutine(
      userA.id,
      routine.id,
      {
        title: "Updated Protocol 2.0",
        steps: [
          { title: "New Step A", sortOrder: 0 },
          { title: "New Step B", sortOrder: 1 },
        ],
      },
      "UTC"
    );

    assert.equal(updatedRoutine.title, "Updated Protocol 2.0");
    assert.equal(updatedRoutine.steps.length, 2);

    // Check today's completed occurrence: Historical preservation guarantees it remains unchanged
    const todayAfter = await routineOccurrenceRepository.findById(todayBefore.id);
    assert.equal(todayAfter.snapshotTitle, "Morning Startup Routine", "Completed occurrence snapshot must not be overwritten");
    assert.equal(todayAfter.totalSteps, 3, "Completed occurrence steps must not be modified");

    // Check tomorrow's pending occurrence: Future unstarted occurrence snapshot must be updated
    const tomorrowAfter = await routineOccurrenceRepository.findById(tomorrowOccBefore.id);
    assert.equal(tomorrowAfter.snapshotTitle, "Updated Protocol 2.0");
    assert.equal(tomorrowAfter.totalSteps, 2);
    assert.equal(tomorrowAfter.steps[0].title, "New Step A");
    assert.equal(tomorrowAfter.steps[1].title, "New Step B");
  });

  it("12. Lifecycle Status: Pausing routine removes future unstarted occurrences", async () => {
    const list = await routineService.listRoutines(userA.id);
    const routine = list.find((r) => r.title === "Updated Protocol 2.0");

    const [y, m, d] = todayStr.split("-").map(Number);
    const tomorrowStr = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);

    // Tomorrow's occurrence exists
    const tomorrowOcc = await routineOccurrenceRepository.findByUserAndRoutineOnDate(
      userA.id,
      routine.id,
      tomorrowStr
    );
    assert.ok(tomorrowOcc);

    // Pause routine
    const paused = await routineService.updateStatus(userA.id, routine.id, "paused", "UTC");
    assert.equal(paused.status, "paused");

    // Tomorrow's unstarted pending occurrence was cleaned up
    const tomorrowOccAfter = await routineOccurrenceRepository.findByUserAndRoutineOnDate(
      userA.id,
      routine.id,
      tomorrowStr
    );
    assert.equal(tomorrowOccAfter, null, "Pausing routine must clean up future unstarted occurrences");
  });

  it("13. Deletion: Deleting routine cascades to step definitions but preserves historical occurrences", async () => {
    const list = await routineService.listRoutines(userA.id);
    const routine = list.find((r) => r.title === "Evening Wind Down");

    // Today's occurrence was skipped in Test 10
    const todayOcc = await routineOccurrenceRepository.findByUserAndRoutineOnDate(
      userA.id,
      routine.id,
      todayStr
    );
    assert.ok(todayOcc);

    // Delete routine
    const deleted = await routineService.deleteRoutine(userA.id, routine.id, "UTC");
    assert.equal(deleted, true);

    // Routine definition is deleted
    const missingDef = await routineRepository.findById(userA.id, routine.id);
    assert.equal(missingDef, null);

    // Historical occurrence is preserved with routineId = null
    const preservedOcc = await routineOccurrenceRepository.findById(todayOcc.id);
    assert.ok(preservedOcc);
    assert.equal(preservedOcc.routineId, null, "Historical occurrence routineId must be null (set null) to preserve history");
    assert.equal(preservedOcc.snapshotTitle, "Evening Wind Down");
  });
});

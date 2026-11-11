import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import userRepository from "../repositories/userRepository.js";
import routineRepository from "../repositories/routineRepository.js";
import routineOccurrenceRepository from "../repositories/routineOccurrenceRepository.js";
import routineService from "../services/routineService.js";
import streakService from "../services/streakService.js";
import streakRepository from "../repositories/streakRepository.js";
import dailyStatsRepository from "../repositories/dailyStatsRepository.js";
import taskRepository from "../repositories/taskRepository.js";
import taskOccurrenceRepository from "../repositories/taskOccurrenceRepository.js";
import { getProductDate } from "../utils/dateUtils.js";
import { closePgPool } from "../db/index.js";

describe("Routine V1: Daily Progress, Rollover & Streak Integration Suite", () => {
  let testUser = null;
  const todayStr = getProductDate(new Date(), "UTC");
  const yesterdayStr = (() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 1);
    return getProductDate(d, "UTC");
  })();
  const twoDaysAgoStr = (() => {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - 2);
    return getProductDate(d, "UTC");
  })();

  before(async () => {
    const rand = Math.random().toString(36).slice(2, 8);
    testUser = await userRepository.create({
      username: `rt_prog_${rand}`,
      fullName: "Routine Progress Test User",
      email: `rt_prog_${rand}@athena.test`,
      password: "Password123!",
      accountType: "user",
      isEmailVerified: true,
    });
  });

  after(async () => {
    if (testUser?.id) {
      await userRepository.delete(testUser.id).catch(() => null);
    }
    await closePgPool();
  });

  it("1. Single commitment: A completed routine contributes exactly 1 completed commitment", () => {
    const taskOccs = [];
    const routineOccs = [
      {
        id: "r1",
        status: "completed",
        completedSteps: 3,
        totalSteps: 3,
      },
    ];

    const evalResult = streakService.evaluateCommitmentsArray(taskOccs, routineOccs, true);
    assert.strictEqual(evalResult.totalPlanned, 1);
    assert.strictEqual(evalResult.effectivePlanned, 1);
    assert.strictEqual(evalResult.completedCommitments, 1);
    assert.strictEqual(evalResult.routinesCompleted, 1);
    assert.strictEqual(evalResult.tasksCompleted, 0); // Preserved task-only
    assert.strictEqual(evalResult.completionRate, 1.0);
    assert.strictEqual(evalResult.state, "green");
    assert.strictEqual(evalResult.resultType, "success");
  });

  it("2. Zero fractional credit: A multi-step routine with partial steps completed gives 0 credit", () => {
    const taskOccs = [];
    const routineOccs = [
      {
        id: "r2",
        status: "in_progress",
        completedSteps: 3,
        totalSteps: 4,
      },
    ];

    const evalResult = streakService.evaluateCommitmentsArray(taskOccs, routineOccs, false);
    assert.strictEqual(evalResult.totalPlanned, 1);
    assert.strictEqual(evalResult.effectivePlanned, 1);
    assert.strictEqual(evalResult.completedCommitments, 0);
    assert.strictEqual(evalResult.routinesCompleted, 0);
    assert.strictEqual(evalResult.completionRate, 0);
    assert.strictEqual(evalResult.state, "red");
    assert.strictEqual(evalResult.resultType, "failed");
  });

  it("3. Denominator safety: Skipped routine occurrences do not penalize completion rates", () => {
    // 1 completed task, 1 skipped routine
    const taskOccs = [
      {
        id: "t1",
        outcome: "completed",
      },
    ];
    const routineOccs = [
      {
        id: "r3",
        status: "skipped",
        completedSteps: 0,
        totalSteps: 2,
      },
    ];

    const evalResult = streakService.evaluateCommitmentsArray(taskOccs, routineOccs, true);
    assert.strictEqual(evalResult.totalPlanned, 2);
    assert.strictEqual(evalResult.effectivePlanned, 1); // 2 total - 1 skipped = 1
    assert.strictEqual(evalResult.completedCommitments, 1);
    assert.strictEqual(evalResult.completionRate, 1.0);
    assert.strictEqual(evalResult.state, "green");
    assert.strictEqual(evalResult.resultType, "success");
  });

  it("4. Neutral days: Days with 0 effective commitments remain neutral", () => {
    // 0 tasks, 1 skipped routine
    const taskOccs = [];
    const routineOccs = [
      {
        id: "r4",
        status: "skipped",
      },
    ];

    const evalResult = streakService.evaluateCommitmentsArray(taskOccs, routineOccs, false);
    assert.strictEqual(evalResult.totalPlanned, 1);
    assert.strictEqual(evalResult.effectivePlanned, 0);
    assert.strictEqual(evalResult.completionRate, 0);
    assert.strictEqual(evalResult.state, "neutral");
    assert.strictEqual(evalResult.resultType, "neutral");
  });

  it("5. Routine-only streak: Completing a routine on a taskless day advances streak", async () => {
    // Create routine definition for user
    const routine = await routineService.createRoutine(testUser.id, {
      title: "Daily Morning Protocol",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [{ title: "Drink cold water" }, { title: "10 min stretch" }],
    });

    // Ensure today's occurrence
    const occs = await routineService.getTodayOccurrences(testUser.id, new Date(), "UTC");
    assert.strictEqual(occs.length >= 1, true);
    const todayOcc = occs.find((o) => o.routineId === routine.id);
    assert.ok(todayOcc);

    // Complete all steps
    for (const step of todayOcc.steps) {
      await routineService.completeStep(testUser.id, todayOcc.id, step.id, true);
    }

    // Process daily streak
    const streakResult = await streakService.processDailyStreak(testUser.id, new Date(), "UTC");
    assert.strictEqual(streakResult.plannedCount >= 1, true);
    assert.strictEqual(streakResult.completedCount >= 1, true);
    assert.strictEqual(streakResult.routinesCompleted >= 1, true);
    assert.strictEqual(streakResult.state, "green");
    assert.strictEqual(streakResult.currentStreak >= 1, true);
  });

  it("6. Rollover: Unfinished routine becomes missed while preserving step records", async () => {
    // Manually create an occurrence for yesterday with 1 completed step and 1 pending step
    const routine = await routineService.createRoutine(testUser.id, {
      title: "Evening Reflection Routine",
      recurrenceType: "daily",
      startProductDate: twoDaysAgoStr,
      steps: [{ title: "Review tasks" }, { title: "Set top priorities" }],
    });

    // Create occurrence for yesterday
    const occ = await routineOccurrenceRepository.createOccurrenceWithSteps(
      testUser.id,
      {
        routineId: routine.id,
        productDate: yesterdayStr,
        snapshotTitle: routine.title,
      },
      routine.steps
    );

    // Complete first step to progress occurrence to in_progress
    const inProgOcc = await routineService.completeStep(
      testUser.id,
      occ.id,
      occ.steps[0].id,
      true
    );

    // Verify initial state
    assert.strictEqual(inProgOcc.status, "in_progress");
    assert.strictEqual(inProgOcc.completedSteps, 1);

    // Run rollover for today
    const missedCount = await routineService.evaluateMissedOccurrences(testUser.id, new Date(), "UTC");
    assert.strictEqual(missedCount >= 1, true);

    // Verify occurrence is now 'missed'
    const updatedOcc = await routineOccurrenceRepository.findById(occ.id);
    assert.strictEqual(updatedOcc.status, "missed");
    assert.strictEqual(updatedOcc.completedSteps, 1); // Preserved step count
    assert.strictEqual(updatedOcc.steps[0].status, "completed"); // Preserved step status
    assert.strictEqual(updatedOcc.steps[1].status, "pending");
  });

  it("7. Rollover boundary safety: Future and today routine occurrences are not rolled over", async () => {
    const futureDate = "2099-01-01";
    const routine = await routineService.createRoutine(testUser.id, {
      title: "Century Routine",
      recurrenceType: "daily",
      startProductDate: futureDate,
      steps: [{ title: "Step 1" }],
    });

    const futureOcc = await routineOccurrenceRepository.createOccurrenceWithSteps(testUser.id, {
      routineId: routine.id,
      productDate: futureDate,
      status: "pending",
      totalSteps: 1,
      completedSteps: 0,
      snapshotTitle: routine.title,
      steps: [{ id: routine.steps[0].id, title: "Step 1", sortOrder: 0, status: "pending" }],
    });

    // Run rollover as of today
    await routineService.evaluateMissedOccurrences(testUser.id, new Date(), "UTC");

    // Verify future occurrence is STILL 'pending'
    const fetchedFuture = await routineOccurrenceRepository.findById(futureOcc.id);
    assert.strictEqual(fetchedFuture.status, "pending");
  });

  it("8. Idempotency: Multiple runs of rollover and daily evaluation do not double count", async () => {
    // Run evaluation multiple times
    const res1 = await streakService.processDailyStreak(testUser.id, new Date(), "UTC");
    const res2 = await streakService.processDailyStreak(testUser.id, new Date(), "UTC");
    const res3 = await streakService.processDailyStreak(testUser.id, new Date(), "UTC");

    assert.strictEqual(res1.currentStreak, res2.currentStreak);
    assert.strictEqual(res2.currentStreak, res3.currentStreak);
    assert.strictEqual(res1.plannedCount, res2.plannedCount);
    assert.strictEqual(res1.completedCount, res2.completedCount);
    assert.strictEqual(res1.completionRate, res2.completionRate);
  });

  it("9. Combined task and routine semantics: Task counters remain strictly task-only", () => {
    const taskOccs = [
      { id: "t1", outcome: "completed" },
      { id: "t2", outcome: "missed" },
    ];
    const routineOccs = [
      { id: "r1", status: "completed" },
      { id: "r2", status: "skipped" },
    ];

    const result = streakService.evaluateCommitmentsArray(taskOccs, routineOccs, false);

    // Total commitments: 2 tasks + 2 routines = 4
    assert.strictEqual(result.totalPlanned, 4);
    // Effective: 2 tasks + (2 - 1 skipped routine) = 3
    assert.strictEqual(result.effectivePlanned, 3);
    // Completed commitments: 1 task + 1 routine = 2
    assert.strictEqual(result.completedCommitments, 2);

    // Strictly separate task metrics
    assert.strictEqual(result.tasksCompleted, 1);
    assert.strictEqual(result.tasksMissed, 1);
    assert.strictEqual(result.tasksTotalPlanned, 2);

    // Strictly separate routine metrics
    assert.strictEqual(result.routinesCompleted, 1);
    assert.strictEqual(result.routinesSkipped, 1);
    assert.strictEqual(result.routinesTotalPlanned, 2);

    // Combined rate: 2 completed / 3 effective = 0.6667 (< 0.8 => yellow/partial)
    assert.strictEqual(result.completionRate.toFixed(2), "0.67");
    assert.strictEqual(result.state, "yellow");
    assert.strictEqual(result.resultType, "partial");
  });

  it("10. Historical monthly statistics: Returns explicit routine metrics alongside task metrics", async () => {
    const year = parseInt(todayStr.slice(0, 4), 10);
    const month = parseInt(todayStr.slice(5, 7), 10);

    const monthlyStats = await streakService.getMonthlyStats(testUser.id, year, month, "UTC");
    assert.ok(Array.isArray(monthlyStats));

    const todayStat = monthlyStats.find((s) => s.productDate === todayStr);
    assert.ok(todayStat);
    assert.ok(todayStat.commitmentsPlanned !== undefined);
    assert.ok(todayStat.commitmentsEffective !== undefined);
    assert.ok(todayStat.routinesPlanned !== undefined);
    assert.ok(todayStat.routinesCompleted !== undefined);
    assert.ok(todayStat.tasksPlanned !== undefined);
    assert.ok(todayStat.tasksCompleted !== undefined);
  });
});

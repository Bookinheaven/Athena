import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import userRepository from "../repositories/userRepository.js";
import routineRepository from "../repositories/routineRepository.js";
import routineOccurrenceRepository from "../repositories/routineOccurrenceRepository.js";
import routineService from "../services/routineService.js";
import scheduleService from "../services/scheduleService.js";
import scheduleBlockRepository from "../repositories/scheduleBlockRepository.js";
import sessionService from "../services/sessionService.js";
import sessionRepository from "../repositories/sessionRepository.js";
import taskRepository from "../repositories/taskRepository.js";
import taskService from "../services/taskService.js";
import { closePgPool, getPgPool } from "../db/index.js";
import { getProductDate } from "../utils/dateUtils.js";

describe("Routine V1: ScheduleBlock & Focus Integration Suite", () => {
  let userA = null;
  let userB = null;
  let routineA = null;
  let occA = null;
  const todayStr = getProductDate(new Date(), "UTC");

  before(async () => {
    const randA = Math.random().toString(36).slice(2, 8);
    userA = await userRepository.create({
      username: `rt_int_a_${randA}`,
      fullName: "Routine Integration User A",
      email: `rt_int_a_${randA}@athena.test`,
      password: "Password123!",
      accountType: "user",
      isEmailVerified: true,
    });

    const randB = Math.random().toString(36).slice(2, 8);
    userB = await userRepository.create({
      username: `rt_int_b_${randB}`,
      fullName: "Routine Integration User B",
      email: `rt_int_b_${randB}@athena.test`,
      password: "Password123!",
      accountType: "user",
      isEmailVerified: true,
    });

    routineA = await routineService.createRoutine(userA.id, {
      title: "Morning Flow Integration",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [
        { title: "Meditation", estimatedMinutes: 10, sortOrder: 0 },
        { title: "Journaling", estimatedMinutes: 15, sortOrder: 1 },
      ],
    });

    const occurrences = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    occA = occurrences.find((o) => o.routineId === routineA.id);
    assert.ok(occA, "Occurrence A must exist for today");
  });

  after(async () => {
    if (userA?.id) await userRepository.delete(userA.id).catch(() => null);
    if (userB?.id) await userRepository.delete(userB.id).catch(() => null);
    await closePgPool();
  });

  it("1. ScheduleBlock Validation: Rejects block with both taskId and routineOccurrenceId", async () => {
    await assert.rejects(
      async () => {
        await scheduleService.createScheduleBlock(userA.id, {
          taskId: "some-task-id",
          routineOccurrenceId: occA.id,
          startTime: new Date().toISOString(),
          endTime: new Date(Date.now() + 30 * 60000).toISOString(),
        });
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /either a taskId or a routineOccurrenceId/);
        return true;
      }
    );
  });

  it("2. ScheduleBlock Ownership: Rejects block targeting another user's routine occurrence", async () => {
    await assert.rejects(
      async () => {
        await scheduleService.createScheduleBlock(userB.id, {
          routineOccurrenceId: occA.id,
          startTime: new Date().toISOString(),
          endTime: new Date(Date.now() + 30 * 60000).toISOString(),
        });
      },
      (err) => {
        assert.equal(err.statusCode, 404);
        return true;
      }
    );
  });

  it("3. ScheduleBlock Creation: Successfully schedules a routine occurrence block", async () => {
    const start = new Date();
    const end = new Date(start.getTime() + 25 * 60000);

    const block = await scheduleService.createScheduleBlock(userA.id, {
      routineOccurrenceId: occA.id,
      date: todayStr,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
    });

    assert.ok(block.id);
    assert.equal(block.routineOccurrenceId, occA.id);
    assert.equal(block.status, "scheduled");
    assert.equal(block.durationMinutes, 25);
    assert.ok(block.routineOccurrence);
    assert.equal(block.routineOccurrence.snapshotTitle, "Morning Flow Integration");
  });

  it("4. ScheduleBlock Uniqueness: Rejects duplicate schedule block for the same routine occurrence", async () => {
    const start = new Date();
    const end = new Date(start.getTime() + 30 * 60000);

    await assert.rejects(
      async () => {
        await scheduleService.createScheduleBlock(userA.id, {
          routineOccurrenceId: occA.id,
          date: todayStr,
          startTime: start.toISOString(),
          endTime: end.toISOString(),
        });
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /already exists/);
        return true;
      }
    );
  });

  it("5. ScheduleBlock Population: getScheduleBlocks correctly returns populated routineOccurrence", async () => {
    const blocks = await scheduleService.getScheduleBlocks(userA.id, { date: todayStr });
    const routineBlock = blocks.find((b) => b.routineOccurrenceId === occA.id);

    assert.ok(routineBlock, "Populated routine block should be found");
    assert.ok(routineBlock.routineOccurrence);
    assert.equal(routineBlock.routineOccurrence.snapshotTitle, "Morning Flow Integration");
    assert.equal(routineBlock.routineOccurrence.steps.length, 2);
  });

  it("6. Status Sync on Skip/Unskip: Routine occurrence skip marks block skipped, unskip returns to scheduled", async () => {
    // Skip routine occurrence
    await routineService.skipOccurrence(userA.id, occA.id);

    let blocks = await scheduleService.getScheduleBlocks(userA.id, { date: todayStr });
    let block = blocks.find((b) => b.routineOccurrenceId === occA.id);
    assert.equal(block.status, "skipped", "Schedule block must be synced to skipped");

    // Unskip routine occurrence
    await routineService.unskipOccurrence(userA.id, occA.id);

    blocks = await scheduleService.getScheduleBlocks(userA.id, { date: todayStr });
    block = blocks.find((b) => b.routineOccurrenceId === occA.id);
    assert.equal(block.status, "scheduled", "Schedule block must return to scheduled");
  });

  it("7. Status Sync on Completion: Completing all steps marks routine and block completed", async () => {
    const step1 = occA.steps[0];
    const step2 = occA.steps[1];

    // Complete step 1 -> in_progress
    await routineService.completeStep(userA.id, occA.id, step1.id, true);
    let blocks = await scheduleService.getScheduleBlocks(userA.id, { date: todayStr });
    let block = blocks.find((b) => b.routineOccurrenceId === occA.id);
    assert.equal(block.status, "scheduled", "Block stays scheduled while in_progress");

    // Complete step 2 -> completed
    await routineService.completeStep(userA.id, occA.id, step2.id, true);
    blocks = await scheduleService.getScheduleBlocks(userA.id, { date: todayStr });
    block = blocks.find((b) => b.routineOccurrenceId === occA.id);
    assert.equal(block.status, "completed", "Block must sync to completed when routine completes");

    // Uncomplete step 2 -> returns to scheduled
    await routineService.completeStep(userA.id, occA.id, step2.id, false);
    blocks = await scheduleService.getScheduleBlocks(userA.id, { date: todayStr });
    block = blocks.find((b) => b.routineOccurrenceId === occA.id);
    assert.equal(block.status, "scheduled", "Block returns to scheduled if step uncompleted");
  });

  it("8. Focus Session Association: Starting focus session with schedule block targeting another user's routine occurrence fails", async () => {
    const blocks = await scheduleService.getScheduleBlocks(userA.id, { date: todayStr });
    const routineBlock = blocks.find((b) => b.routineOccurrenceId === occA.id);

    await assert.rejects(
      async () => {
        await sessionService.start(userB.id, {
          sessionId: "test-sess-userb-fail",
          sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
          scheduleBlockId: routineBlock.id,
        });
      },
      (err) => {
        assert.match(err.message, /access denied/i);
        return true;
      }
    );
  });

  it("9. Focus Session Runtime: Successfully runs a focus session on a routine occurrence schedule block", async () => {
    const blocks = await scheduleService.getScheduleBlocks(userA.id, { date: todayStr });
    const routineBlock = blocks.find((b) => b.routineOccurrenceId === occA.id);

    const session = await sessionService.start(userA.id, {
      sessionId: "test-sess-usera-routine-pass",
      sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
      scheduleBlockId: routineBlock.id,
    });

    assert.ok(session);
    assert.equal(session.scheduleBlockId, routineBlock.id);
    assert.equal(session.routineOccurrenceId, occA.id);
    assert.equal(session.routineStepOccurrenceId, null);
    assert.equal(session.status, "active");

    // Direct PostgreSQL persistence assertion
    const pool = getPgPool();
    const dbRes = await pool.query(
      `SELECT routine_occurrence_id, routine_step_occurrence_id, schedule_block_id
       FROM sessions
       WHERE client_session_id = $1 AND user_id = $2`,
      ["test-sess-usera-routine-pass", userA.id]
    );
    assert.equal(dbRes.rows.length, 1);
    const row = dbRes.rows[0];
    assert.equal(row.routine_occurrence_id, occA.id);
    assert.equal(row.routine_step_occurrence_id, null);
    assert.equal(row.schedule_block_id, routineBlock.id);
  });

  it("10. Focus Session Hydration: Successfully hydrates routine associations on getSession and findById", async () => {
    // Hydrate by client_session_id via service / repository
    const hydratedByClient = await sessionService.getSession(userA.id, "test-sess-usera-routine-pass");
    assert.ok(hydratedByClient);
    assert.equal(hydratedByClient.routineOccurrenceId, occA.id);
    assert.equal(hydratedByClient.routineStepOccurrenceId, null);
    assert.ok(hydratedByClient.scheduleBlockId);

    // Hydrate by primary key UUID
    const hydratedById = await sessionRepository.findById(hydratedByClient.id);
    assert.ok(hydratedById);
    assert.equal(hydratedById.routineOccurrenceId, occA.id);
    assert.equal(hydratedById.routineStepOccurrenceId, null);
    assert.equal(hydratedById.scheduleBlockId, hydratedByClient.scheduleBlockId);
  });

  it("11. Focus Session Review: Explicit completion updates the associated routine step", async () => {
    // Create dedicated routine for review tests
    const routineRev = await routineService.createRoutine(userA.id, {
      title: "Review Flow Routine 1",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [
        { title: "Review Step 1", estimatedMinutes: 10, sortOrder: 0 },
        { title: "Review Step 2", estimatedMinutes: 15, sortOrder: 1 },
      ],
    });
    const occs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const occRev = occs.find((o) => o.routineId === routineRev.id);
    assert.ok(occRev && occRev.steps.length === 2);
    const step1 = occRev.steps[0];

    // Start session associated with step 1
    const session = await sessionService.start(userA.id, {
      sessionId: "test-sess-review-step-1",
      sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
      routineOccurrenceId: occRev.id,
      routineStepOccurrenceId: step1.id,
    });
    assert.equal(session.routineStepOccurrenceId, step1.id);

    // Submit review with explicit completed outcome
    const reviewed = await sessionService.feedback(userA.id, {
      sessionId: "test-sess-review-step-1",
      routineStepOutcome: "completed",
      feedback: {
        mood: 4,
        focus: 5,
        routineStepOutcome: "completed",
      },
    });
    assert.ok(reviewed);
    assert.equal(reviewed.sessionTaskOutcome, "completed");

    // Verify step occurrence is completed
    const updatedStep = await routineOccurrenceRepository.findStepOccurrenceById(step1.id);
    assert.equal(updatedStep.status, "completed");
    assert.ok(updatedStep.completedAt);

    // Verify parent occurrence is in_progress with 1 of 2 steps completed
    const parentOcc = await routineOccurrenceRepository.findById(userA.id, occRev.id);
    assert.equal(parentOcc.status, "in_progress");
    assert.equal(parentOcc.completedSteps, 1);
    assert.equal(parentOcc.totalSteps, 2);
  });

  it("12. Focus Session Review: Non-completed outcome does not complete the step", async () => {
    const routineRev = await routineService.createRoutine(userA.id, {
      title: "Review Flow Routine 2",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [
        { title: "Non-complete Step 1", estimatedMinutes: 10, sortOrder: 0 },
        { title: "Non-complete Step 2", estimatedMinutes: 15, sortOrder: 1 },
      ],
    });
    const occs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const occRev = occs.find((o) => o.routineId === routineRev.id);
    const step1 = occRev.steps[0];
    const step2 = occRev.steps[1];

    // Review step 1 with partially_completed
    await sessionService.start(userA.id, {
      sessionId: "test-sess-review-partial",
      sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
      routineOccurrenceId: occRev.id,
      routineStepOccurrenceId: step1.id,
    });
    await sessionService.feedback(userA.id, {
      sessionId: "test-sess-review-partial",
      routineStepOutcome: "partially_completed",
      feedback: { mood: 3, focus: 3, routineStepOutcome: "partially_completed" },
    });

    const step1Db = await routineOccurrenceRepository.findStepOccurrenceById(step1.id);
    assert.equal(step1Db.status, "pending");
    assert.equal(step1Db.completedAt, null);

    // Review step 2 with not_completed
    await sessionService.start(userA.id, {
      sessionId: "test-sess-review-not-done",
      sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
      routineOccurrenceId: occRev.id,
      routineStepOccurrenceId: step2.id,
    });
    await sessionService.feedback(userA.id, {
      sessionId: "test-sess-review-not-done",
      routineStepOutcome: "not_completed",
      feedback: { mood: 2, focus: 2, routineStepOutcome: "not_completed" },
    });

    const step2Db = await routineOccurrenceRepository.findStepOccurrenceById(step2.id);
    assert.equal(step2Db.status, "pending");
    assert.equal(step2Db.completedAt, null);

    // Parent occurrence remains pending with 0 completed steps
    const parentOcc = await routineOccurrenceRepository.findById(userA.id, occRev.id);
    assert.equal(parentOcc.status, "pending");
    assert.equal(parentOcc.completedSteps, 0);
  });

  it("13. Focus Session Review: Routine-level session does not complete all steps", async () => {
    const routineRev = await routineService.createRoutine(userA.id, {
      title: "Routine-Level Only Routine",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [
        { title: "Routine Step A", estimatedMinutes: 10, sortOrder: 0 },
        { title: "Routine Step B", estimatedMinutes: 15, sortOrder: 1 },
      ],
    });
    const occs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const occRev = occs.find((o) => o.routineId === routineRev.id);

    // Session linked to routine occurrence ONLY, not to any specific step
    await sessionService.start(userA.id, {
      sessionId: "test-sess-routine-level-only",
      sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
      routineOccurrenceId: occRev.id,
    });

    // Submit review with completed
    await sessionService.feedback(userA.id, {
      sessionId: "test-sess-routine-level-only",
      taskOutcome: "completed",
      feedback: { mood: 4, focus: 4, taskOutcome: "completed" },
    });

    // Check steps: none must be completed
    const stepA = await routineOccurrenceRepository.findStepOccurrenceById(occRev.steps[0].id);
    const stepB = await routineOccurrenceRepository.findStepOccurrenceById(occRev.steps[1].id);
    assert.equal(stepA.status, "pending");
    assert.equal(stepB.status, "pending");

    // Parent occurrence must remain pending with 0 completed steps
    const parentOcc = await routineOccurrenceRepository.findById(userA.id, occRev.id);
    assert.equal(parentOcc.status, "pending");
    assert.equal(parentOcc.completedSteps, 0);
  });

  it("14. Focus Session Review: Ownership or association mismatches are rejected", async () => {
    const routineRev = await routineService.createRoutine(userA.id, {
      title: "Mismatch Check Routine",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [
        { title: "Mismatch Step 1", estimatedMinutes: 10, sortOrder: 0 },
      ],
    });
    const occs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const occRev = occs.find((o) => o.routineId === routineRev.id);
    const step1 = occRev.steps[0];

    // Case A: User B session reviews User A's routine occurrence (simulating tampered DB record)
    await sessionRepository.create(userB.id, {
      sessionId: "test-sess-userb-mismatch",
      sessionType: "quick",
      status: "active",
      durationSeconds: 1500,
      routineOccurrenceId: occRev.id,
      routineStepOccurrenceId: step1.id,
    });
    await assert.rejects(
      async () => {
        await sessionService.feedback(userB.id, {
          sessionId: "test-sess-userb-mismatch",
          routineStepOutcome: "completed",
        });
      },
      (err) => {
        assert.match(err.message, /not found or access denied/i);
        return true;
      }
    );

    // Case B: User A session where step occurrence belongs to a different routine occurrence (simulating tampered DB record)
    const otherRoutine = await routineService.createRoutine(userA.id, {
      title: "Other Routine Definition",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [{ title: "Other Step", estimatedMinutes: 10, sortOrder: 0 }],
    });
    const otherOccs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const otherOcc = otherOccs.find((o) => o.routineId === otherRoutine.id);

    await sessionRepository.create(userA.id, {
      sessionId: "test-sess-usera-cross-assoc",
      sessionType: "quick",
      status: "active",
      durationSeconds: 1500,
      routineOccurrenceId: occRev.id,
      routineStepOccurrenceId: otherOcc.steps[0].id, // Mismatched step!
    });
    await assert.rejects(
      async () => {
        await sessionService.feedback(userA.id, {
          sessionId: "test-sess-usera-cross-assoc",
          routineStepOutcome: "completed",
        });
      },
      (err) => {
        assert.match(err.message, /does not match/i);
        return true;
      }
    );
  });

  it("15. Focus Session Review: Repeated submission does not duplicate progress", async () => {
    const routineRev = await routineService.createRoutine(userA.id, {
      title: "Idempotent Review Routine",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [
        { title: "Idempotent Step 1", estimatedMinutes: 10, sortOrder: 0 },
        { title: "Idempotent Step 2", estimatedMinutes: 15, sortOrder: 1 },
      ],
    });
    const occs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const occRev = occs.find((o) => o.routineId === routineRev.id);
    const step1 = occRev.steps[0];

    await sessionService.start(userA.id, {
      sessionId: "test-sess-idempotent-1",
      sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
      routineOccurrenceId: occRev.id,
      routineStepOccurrenceId: step1.id,
    });

    // First review
    await sessionService.feedback(userA.id, {
      sessionId: "test-sess-idempotent-1",
      routineStepOutcome: "completed",
      feedback: { mood: 4, focus: 4, routineStepOutcome: "completed" },
    });

    let parentOcc = await routineOccurrenceRepository.findById(userA.id, occRev.id);
    assert.equal(parentOcc.completedSteps, 1);
    assert.equal(parentOcc.status, "in_progress");

    // Second repeated review
    await sessionService.feedback(userA.id, {
      sessionId: "test-sess-idempotent-1",
      routineStepOutcome: "completed",
      feedback: { mood: 5, focus: 5, routineStepOutcome: "completed" },
    });

    parentOcc = await routineOccurrenceRepository.findById(userA.id, occRev.id);
    assert.equal(parentOcc.completedSteps, 1, "Completed steps must remain 1 without double-counting");
    assert.equal(parentOcc.status, "in_progress");

    // Third review directly on recordTaskOutcome
    await sessionService.recordTaskOutcome(userA.id, {
      sessionId: "test-sess-idempotent-1",
      routineStepOutcome: "completed",
    });

    parentOcc = await routineOccurrenceRepository.findById(userA.id, occRev.id);
    assert.equal(parentOcc.completedSteps, 1, "Direct recordTaskOutcome must also remain idempotent");
  });

  it("16. Focus Session Review: Existing task-review behavior remains intact", async () => {
    const task = await taskService.createTask(userA.id, {
      title: "Task Review Regression Check",
      plannedDate: new Date(),
    });
    assert.ok(task && task.id);

    await sessionService.start(userA.id, {
      sessionId: "test-sess-task-regression",
      sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
      taskIds: [task.id],
    });

    await sessionService.feedback(userA.id, {
      sessionId: "test-sess-task-regression",
      taskOutcome: "completed",
      feedback: { mood: 5, focus: 4, taskOutcome: "completed" },
    });

    const updatedTask = await taskRepository.findById(userA.id, task.id);
    assert.equal(updatedTask.status, "completed");

    const session = await sessionService.getSession(userA.id, "test-sess-task-regression");
    assert.equal(session.sessionTaskOutcome, "completed");
  });

  it("17. Step-level Focus Start: Successfully starts session from routine step with proper persistence and hydration", async () => {
    const routineStepFocus = await routineService.createRoutine(userA.id, {
      title: "Step Focus Launch Routine",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [
        { title: "Target Step One", estimatedMinutes: 20, sortOrder: 0 },
        { title: "Target Step Two", estimatedMinutes: 10, sortOrder: 1 },
      ],
    });
    const occs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const occ = occs.find((o) => o.routineId === routineStepFocus.id);
    const targetStep = occ.steps[0];

    const started = await sessionService.start(userA.id, {
      sessionId: "test-sess-step-start-17",
      sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1200 }],
      routineOccurrenceId: occ.id,
      routineStepOccurrenceId: targetStep.id,
      title: `${routineStepFocus.title}: ${targetStep.title}`,
    });

    assert.ok(started);
    assert.equal(started.routineOccurrenceId, occ.id);
    assert.equal(started.routineStepOccurrenceId, targetStep.id);
    assert.equal(started.routineTitle, "Step Focus Launch Routine");
    assert.equal(started.routineStepTitle, "Target Step One");

    const fetched = await sessionService.getSession(userA.id, "test-sess-step-start-17");
    assert.equal(fetched.routineOccurrenceId, occ.id);
    assert.equal(fetched.routineStepOccurrenceId, targetStep.id);
    assert.equal(fetched.routineTitle, "Step Focus Launch Routine");
    assert.equal(fetched.routineStepTitle, "Target Step One");
  });

  it("18. Step-level Focus Validation: Rejects invalid, skipped, completed, or mismatched steps at start", async () => {
    const routineValid = await routineService.createRoutine(userA.id, {
      title: "Step Validation Routine",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [
        { title: "Step To Complete", estimatedMinutes: 15, sortOrder: 0 },
        { title: "Step To Keep Pending", estimatedMinutes: 10, sortOrder: 1 },
      ],
    });
    const occs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const occ = occs.find((o) => o.routineId === routineValid.id);
    const stepToComplete = occ.steps[0];

    // 18a: Non-owner User B tries to launch session against User A's routine occurrence
    await assert.rejects(
      async () => {
        await sessionService.start(userB.id, {
          sessionId: "test-sess-val-foreign-user",
          sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
          routineOccurrenceId: occ.id,
          routineStepOccurrenceId: stepToComplete.id,
        });
      },
      (err) => {
        assert.equal(err.statusCode, 404);
        assert.match(err.message, /not found or access denied/i);
        return true;
      }
    );

    // 18b: Cross-routine step mismatch (step from another routine)
    const otherRoutine = await routineService.createRoutine(userA.id, {
      title: "Another Definition",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [{ title: "Unrelated Step", estimatedMinutes: 10, sortOrder: 0 }],
    });
    const otherOccs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const otherOcc = otherOccs.find((o) => o.routineId === otherRoutine.id);

    await assert.rejects(
      async () => {
        await sessionService.start(userA.id, {
          sessionId: "test-sess-val-mismatched-step",
          sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
          routineOccurrenceId: occ.id,
          routineStepOccurrenceId: otherOcc.steps[0].id,
        });
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /does not match the associated routine occurrence/i);
        return true;
      }
    );

    // 18c: Launching against an already completed step
    await routineService.completeStep(userA.id, occ.id, stepToComplete.id, true);

    await assert.rejects(
      async () => {
        await sessionService.start(userA.id, {
          sessionId: "test-sess-val-completed-step",
          sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
          routineOccurrenceId: occ.id,
          routineStepOccurrenceId: stepToComplete.id,
        });
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /already completed/i);
        return true;
      }
    );

    // 18d: Launching against a skipped routine occurrence
    const routineToSkip = await routineService.createRoutine(userA.id, {
      title: "Routine To Skip",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [{ title: "Step in Skipped Routine", estimatedMinutes: 10, sortOrder: 0 }],
    });
    const skipOccs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const skipOcc = skipOccs.find((o) => o.routineId === routineToSkip.id);

    await routineService.skipOccurrence(userA.id, skipOcc.id);

    await assert.rejects(
      async () => {
        await sessionService.start(userA.id, {
          sessionId: "test-sess-val-skipped-occ",
          sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
          routineOccurrenceId: skipOcc.id,
          routineStepOccurrenceId: skipOcc.steps[0].id,
        });
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /skipped/i);
        return true;
      }
    );
  });

  it("19. Session Persistence & Recovery Lifecycle: Routine IDs survive checkpoint, active recovery, and review completion", async () => {
    const routineLifecycle = await routineService.createRoutine(userA.id, {
      title: "Lifecycle Routine",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [{ title: "Lifecycle Step", estimatedMinutes: 25, sortOrder: 0 }],
    });
    const occs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const occ = occs.find((o) => o.routineId === routineLifecycle.id);
    const step = occ.steps[0];

    // Start
    await sessionService.start(userA.id, {
      sessionId: "test-sess-lifecycle-19",
      sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
      routineOccurrenceId: occ.id,
      routineStepOccurrenceId: step.id,
    });

    // Active session retrieval (hydration check)
    const activeSession = await sessionRepository.findActiveSession(userA.id);
    assert.ok(activeSession);
    assert.equal(activeSession.clientSessionId, "test-sess-lifecycle-19");
    assert.equal(activeSession.routineOccurrenceId, occ.id);
    assert.equal(activeSession.routineStepOccurrenceId, step.id);
    assert.equal(activeSession.routineTitle, "Lifecycle Routine");
    assert.equal(activeSession.routineStepTitle, "Lifecycle Step");

    // Checkpoint progress update
    await sessionRepository.checkpoint(userA.id, "test-sess-lifecycle-19", {
      totalFocusMinutes: 10,
      totalBreakMinutes: 0,
      currentSegmentIndex: 0,
    });

    const postCheckpoint = await sessionService.getSession(userA.id, "test-sess-lifecycle-19");
    assert.equal(postCheckpoint.routineOccurrenceId, occ.id);
    assert.equal(postCheckpoint.routineStepOccurrenceId, step.id);
    assert.equal(postCheckpoint.routineTitle, "Lifecycle Routine");
    assert.equal(postCheckpoint.routineStepTitle, "Lifecycle Step");

    // End timer session (update status to completed)
    await sessionService.update(userA.id, {
      sessionId: "test-sess-lifecycle-19",
      status: "completed",
    });

    // Complete session review
    await sessionService.feedback(userA.id, {
      sessionId: "test-sess-lifecycle-19",
      routineStepOutcome: "completed",
      feedback: { mood: 5, focus: 5, routineStepOutcome: "completed" },
    });

    const finalizedSession = await sessionService.getSession(userA.id, "test-sess-lifecycle-19");
    assert.equal(finalizedSession.status, "completed");
    assert.equal(finalizedSession.routineOccurrenceId, occ.id);
    assert.equal(finalizedSession.routineStepOccurrenceId, step.id);

    const occAfterReview = await routineOccurrenceRepository.findById(userA.id, occ.id);
    assert.equal(occAfterReview.status, "completed");
    assert.equal(occAfterReview.steps[0].status, "completed");
  });

  it("20. Quick Session & Task Session Non-Regression: Standard sessions start without routine IDs and function properly", async () => {
    // Standard quick session
    const quickSession = await sessionService.start(userA.id, {
      sessionId: "test-sess-quick-standard",
      sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
    });
    assert.ok(quickSession);
    assert.equal(quickSession.routineOccurrenceId, null);
    assert.equal(quickSession.routineStepOccurrenceId, null);
    assert.equal(quickSession.routineTitle, null);

    const fetchedQuick = await sessionService.getSession(userA.id, "test-sess-quick-standard");
    assert.equal(fetchedQuick.routineOccurrenceId, null);
    assert.equal(fetchedQuick.routineStepOccurrenceId, null);

    // Standard task-linked session
    const task = await taskService.createTask(userA.id, {
      title: "Standard Task Session",
      plannedDate: new Date(),
    });
    const taskSession = await sessionService.start(userA.id, {
      sessionId: "test-sess-task-standard",
      sessionSegments: [{ segmentIndex: 0, type: "focus", duration: 1500 }],
      taskIds: [task.id],
    });
    assert.ok(taskSession);
    assert.equal(taskSession.routineOccurrenceId, null);
    assert.equal(taskSession.routineStepOccurrenceId, null);

    const fetchedTask = await sessionService.getSession(userA.id, "test-sess-task-standard");
    assert.equal(fetchedTask.routineOccurrenceId, null);
    assert.equal(fetchedTask.routineStepOccurrenceId, null);
    assert.equal(fetchedTask.taskIds.length, 1);
    assert.equal(fetchedTask.taskIds[0], task.id);
    assert.equal(fetchedTask.tasks[0].taskId, task.id);
  });

  it("21. ScheduleBlock Lifecycle: Rejects scheduling completed, skipped, or missed routine occurrences", async () => {
    // 21a: Completed occurrence
    const completedRoutine = await routineService.createRoutine(userA.id, {
      title: "Completed Routine Guard",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [{ title: "Step Done", estimatedMinutes: 15 }],
    });
    const occs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const compOcc = occs.find((o) => o.routineId === completedRoutine.id);
    await routineService.completeStep(userA.id, compOcc.id, compOcc.steps[0].id, true);

    const compOccReloaded = await routineOccurrenceRepository.findById(userA.id, compOcc.id);
    assert.equal(compOccReloaded.status, "completed");

    const start = new Date();
    const end = new Date(start.getTime() + 30 * 60000);

    await assert.rejects(
      async () => {
        await scheduleService.createScheduleBlock(userA.id, {
          routineOccurrenceId: compOcc.id,
          startTime: start.toISOString(),
          endTime: end.toISOString(),
        });
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /cannot schedule routine occurrence with status 'completed'/i);
        return true;
      }
    );

    // 21b: Skipped occurrence
    const skippedRoutine = await routineService.createRoutine(userA.id, {
      title: "Skipped Routine Guard",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [{ title: "Step To Skip", estimatedMinutes: 15 }],
    });
    const occsSkip = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const skipOcc = occsSkip.find((o) => o.routineId === skippedRoutine.id);
    await routineService.skipOccurrence(userA.id, skipOcc.id);

    await assert.rejects(
      async () => {
        await scheduleService.createScheduleBlock(userA.id, {
          routineOccurrenceId: skipOcc.id,
          startTime: start.toISOString(),
          endTime: end.toISOString(),
        });
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /cannot schedule routine occurrence with status 'skipped'/i);
        return true;
      }
    );
  });

  it("22. ScheduleBlock Movement & Deletion: Routine block updates time and deletes without affecting occurrence", async () => {
    const moveRoutine = await routineService.createRoutine(userA.id, {
      title: "Movable Routine Block",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [{ title: "Movable Step", estimatedMinutes: 30 }],
    });
    const occs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const occ = occs.find((o) => o.routineId === moveRoutine.id);

    const initialStart = new Date(Date.UTC(2026, 9, 17, 10, 0, 0));
    const initialEnd = new Date(Date.UTC(2026, 9, 17, 10, 30, 0));

    const block = await scheduleService.createScheduleBlock(userA.id, {
      routineOccurrenceId: occ.id,
      startTime: initialStart.toISOString(),
      endTime: initialEnd.toISOString(),
    });
    assert.ok(block && block.id);
    assert.equal(block.routineOccurrence.snapshotTitle, "Movable Routine Block");

    // Move block to 14:00
    const movedStart = new Date(Date.UTC(2026, 9, 17, 14, 0, 0));
    const movedEnd = new Date(Date.UTC(2026, 9, 17, 14, 30, 0));

    const updated = await scheduleService.updateScheduleBlock(userA.id, block.id, {
      startTime: movedStart,
      endTime: movedEnd,
    });
    assert.equal(new Date(updated.startTime).toISOString(), movedStart.toISOString());
    assert.equal(new Date(updated.endTime).toISOString(), movedEnd.toISOString());
    assert.equal(updated.routineOccurrence.snapshotTitle, "Movable Routine Block");

    // Delete block
    const deleted = await scheduleService.deleteScheduleBlock(userA.id, block.id);
    assert.ok(deleted);

    const fetchedBlock = await scheduleBlockRepository.findById(block.id);
    assert.equal(fetchedBlock, null);

    // Routine occurrence still exists and remains intact
    const occAfterDelete = await routineOccurrenceRepository.findById(userA.id, occ.id);
    assert.ok(occAfterDelete);
    assert.equal(occAfterDelete.id, occ.id);
    assert.equal(occAfterDelete.status, "pending");
  });

  it("23. ScheduleBlock Routine Duplicate Guard: Rejects second block for the same routine occurrence", async () => {
    const dupRoutine = await routineService.createRoutine(userA.id, {
      title: "Duplicate Check Routine",
      recurrenceType: "daily",
      startProductDate: todayStr,
      steps: [{ title: "Dup Step", estimatedMinutes: 20 }],
    });
    const occs = await routineService.getTodayOccurrences(userA.id, new Date(), "UTC");
    const occ = occs.find((o) => o.routineId === dupRoutine.id);

    const start1 = new Date(Date.UTC(2026, 9, 17, 9, 0, 0));
    const end1 = new Date(Date.UTC(2026, 9, 17, 9, 20, 0));

    const block1 = await scheduleService.createScheduleBlock(userA.id, {
      routineOccurrenceId: occ.id,
      startTime: start1.toISOString(),
      endTime: end1.toISOString(),
    });
    assert.ok(block1 && block1.id);

    const start2 = new Date(Date.UTC(2026, 9, 17, 11, 0, 0));
    const end2 = new Date(Date.UTC(2026, 9, 17, 11, 20, 0));

    await assert.rejects(
      async () => {
        await scheduleService.createScheduleBlock(userA.id, {
          routineOccurrenceId: occ.id,
          startTime: start2.toISOString(),
          endTime: end2.toISOString(),
        });
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /already exists for this routine occurrence/i);
        return true;
      }
    );
  });
});

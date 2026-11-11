import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import userRepository from "../repositories/userRepository.js";
import taskRepository from "../repositories/taskRepository.js";
import routineRepository from "../repositories/routineRepository.js";
import routineOccurrenceRepository from "../repositories/routineOccurrenceRepository.js";
import scheduleBlockRepository from "../repositories/scheduleBlockRepository.js";
import planningContextService from "../services/ai/planningContextService.js";
import aiPlanningService from "../services/ai/aiPlanningService.js";
import { getAiProvider } from "../services/ai/providers/index.js";
import { closePgPool } from "../db/index.js";
import { getProductDate } from "../utils/dateUtils.js";
import { AI_CONFIG } from "../services/ai/aiConfig.js";
import scheduleController from "../controllers/scheduleController.js";

describe("AI Daily Planning Foundation (Milestone 1) Test Suite", () => {
  let userA = null;
  let userB = null;
  let routineA = null;
  let occA = null;
  const testProductDate = "2026-10-18";

  before(async () => {
    const randA = Math.random().toString(36).slice(2, 8);
    userA = await userRepository.create({
      username: `ai_usr_a_${randA}`,
      fullName: "AI Planning User A",
      email: `ai_a_${randA}@athena.test`,
      password: "Password123!",
      accountType: "user",
      isEmailVerified: true,
      timezone: "America/New_York",
    });

    const randB = Math.random().toString(36).slice(2, 8);
    userB = await userRepository.create({
      username: `ai_usr_b_${randB}`,
      fullName: "AI Planning User B",
      email: `ai_b_${randB}@athena.test`,
      password: "Password123!",
      accountType: "user",
      isEmailVerified: true,
      timezone: "UTC",
    });

    // Create routine with explicit estimate (25m) for User A
    routineA = await routineRepository.create(userA.id, {
      title: "Morning Routine A",
      recurrenceType: "daily",
      startProductDate: testProductDate,
      estimatedMinutes: 25,
      steps: [
        { title: "Meditation", sortOrder: 0, estimatedMinutes: 10 },
        { title: "Journaling", sortOrder: 1, estimatedMinutes: 15 },
      ],
    });

    // Create routine occurrence for User A on testProductDate
    occA = await routineOccurrenceRepository.createOccurrenceWithSteps(
      userA.id,
      {
        routineId: routineA.id,
        productDate: testProductDate,
        snapshotTitle: routineA.title,
      },
      routineA.steps
    );
  });

  after(async () => {
    if (userA?.id) await userRepository.delete(userA.id).catch(() => null);
    if (userB?.id) await userRepository.delete(userB.id).catch(() => null);
    await closePgPool();
  });

  it("1. User Isolation: Context retrieval is strictly restricted to the authenticated user", async () => {
    // User A task
    const taskA = await taskRepository.create(userA.id, {
      title: "User A Sensitive Task",
      priority: "high",
      plannedProductDate: testProductDate,
    });

    // User B task
    const taskB = await taskRepository.create(userB.id, {
      title: "User B Private Task",
      priority: "high",
      plannedProductDate: testProductDate,
    });

    const contextA = await planningContextService.assembleContext(userA.id, {
      productDate: testProductDate,
    });

    const candidateIds = contextA.candidates.map((c) => c.id);
    assert.ok(candidateIds.includes(taskA.id), "User A's candidate list must contain taskA");
    assert.ok(!candidateIds.includes(taskB.id), "User A's candidate list must NOT contain User B's task");

    // Clean up tasks
    await taskRepository.delete(userA.id, taskA.id);
    await taskRepository.delete(userB.id, taskB.id);
  });

  it("2. Lifecycle Filtering: Completed, cancelled, and skipped items are excluded from planning", async () => {
    const completedTask = await taskRepository.create(userA.id, {
      title: "Completed Task",
      status: "completed",
      plannedProductDate: testProductDate,
    });

    const cancelledTask = await taskRepository.create(userA.id, {
      title: "Cancelled Task",
      status: "cancelled",
      plannedProductDate: testProductDate,
    });

    const activeTask = await taskRepository.create(userA.id, {
      title: "Active Todo Task",
      status: "todo",
      plannedProductDate: testProductDate,
    });

    const context = await planningContextService.assembleContext(userA.id, {
      productDate: testProductDate,
    });

    const candidateIds = context.candidates.map((c) => c.id);
    assert.ok(!candidateIds.includes(completedTask.id), "Completed task must be excluded");
    assert.ok(!candidateIds.includes(cancelledTask.id), "Cancelled task must be excluded");
    assert.ok(candidateIds.includes(activeTask.id), "Active todo task must be included");

    // Clean up
    await taskRepository.delete(userA.id, completedTask.id);
    await taskRepository.delete(userA.id, cancelledTask.id);
    await taskRepository.delete(userA.id, activeTask.id);
  });

  it("3. Collision Avoidance: Existing blocks are treated as occupied time", async () => {
    const taskExisting = await taskRepository.create(userA.id, {
      title: "Pre-existing Block Task",
      status: "todo",
      plannedProductDate: testProductDate,
    });

    const taskToSchedule = await taskRepository.create(userA.id, {
      title: "New Task to Slot",
      status: "todo",
      plannedProductDate: testProductDate,
    });

    // Schedule pre-existing block from 10:00 to 11:00 UTC
    const existingBlock = await scheduleBlockRepository.create(userA.id, {
      taskId: taskExisting.id,
      productDate: testProductDate,
      startTime: `${testProductDate}T10:00:00.000Z`,
      endTime: `${testProductDate}T11:00:00.000Z`,
      durationMinutes: 60,
    });

    const result = await aiPlanningService.generateDailyPlanningDraft(userA.id, {
      productDate: testProductDate,
      planningWindow: {
        startTime: `${testProductDate}T09:00:00.000Z`,
        endTime: `${testProductDate}T13:00:00.000Z`,
      },
      provider: "mock",
    });

    assert.equal(result.success, true);
    const draft = result.draft;

    // Verify existing block is tracked
    assert.equal(draft.existingBlocks.length, 1);
    assert.equal(draft.existingBlocks[0].id, existingBlock.id);

    // Verify proposed blocks do not overlap with [10:00, 11:00]
    const occStart = new Date(`${testProductDate}T10:00:00.000Z`).getTime();
    const occEnd = new Date(`${testProductDate}T11:00:00.000Z`).getTime();

    for (const b of draft.proposedBlocks) {
      const bStart = new Date(b.startTime).getTime();
      const bEnd = new Date(b.endTime).getTime();
      const overlaps = bStart < occEnd && bEnd > occStart;
      assert.equal(overlaps, false, `Proposed block ${b.title} (${b.startTime} - ${b.endTime}) must not overlap with occupied interval`);
    }

    // Clean up
    await scheduleBlockRepository.delete(userA.id, existingBlock.id);
    await taskRepository.delete(userA.id, taskExisting.id);
    await taskRepository.delete(userA.id, taskToSchedule.id);
  });

  it("4. Deduplication: Already-scheduled routine occurrences are not duplicated", async () => {
    // Schedule occA in a schedule block
    const routineBlock = await scheduleBlockRepository.create(userA.id, {
      routineOccurrenceId: occA.id,
      productDate: testProductDate,
      startTime: `${testProductDate}T09:00:00.000Z`,
      endTime: `${testProductDate}T09:25:00.000Z`,
      durationMinutes: 25,
    });

    const context = await planningContextService.assembleContext(userA.id, {
      productDate: testProductDate,
    });

    const candidateIds = context.candidates.map((c) => c.id);
    assert.ok(
      !candidateIds.includes(occA.id),
      "Already-scheduled routine occurrence must NOT appear in candidate set"
    );

    // Clean up
    await scheduleBlockRepository.delete(userA.id, routineBlock.id);
  });

  it("5. Explicit Assumptions: Missing task durations are marked as assumed", async () => {
    const unestimatedTask = await taskRepository.create(userA.id, {
      title: "Unestimated Feature Task",
      status: "todo",
      plannedProductDate: testProductDate,
    });

    const result = await aiPlanningService.generateDailyPlanningDraft(userA.id, {
      productDate: testProductDate,
      planningWindow: {
        startTime: `${testProductDate}T09:00:00.000Z`,
        endTime: `${testProductDate}T12:00:00.000Z`,
      },
      defaultTaskDurationMinutes: 40,
      provider: "mock",
    });

    assert.equal(result.success, true);
    const proposed = result.draft.proposedBlocks.find((b) => b.targetId === unestimatedTask.id);
    assert.ok(proposed, "Unestimated task should be proposed in draft");
    assert.equal(proposed.durationMinutes, 40);
    assert.equal(proposed.isDurationAssumed, true, "Missing duration must be explicitly flagged as assumed");

    // Routine occurrence A has explicit estimatedMinutes (25m)
    const proposedRoutine = result.draft.proposedBlocks.find((b) => b.targetId === occA.id);
    if (proposedRoutine) {
      assert.equal(proposedRoutine.durationMinutes, 25);
      assert.equal(proposedRoutine.isDurationAssumed, false, "Explicit routine duration must NOT be flagged as assumed");
    }

    assert.ok(result.draft.summary.hasAssumedDurations, "Summary must indicate assumed durations");
    assert.ok(
      result.draft.warnings.some((w) => w.includes("assumed default durations")),
      "Draft must include warning about assumed durations"
    );

    // Clean up
    await taskRepository.delete(userA.id, unestimatedTask.id);
  });

  it("6. Window Bounding: Proposed blocks stay within planning window", async () => {
    const windowStartStr = `${testProductDate}T13:00:00.000Z`;
    const windowEndStr = `${testProductDate}T15:00:00.000Z`;

    const task1 = await taskRepository.create(userA.id, {
      title: "Task Within Window 1",
      priority: "high",
      plannedProductDate: testProductDate,
    });
    const task2 = await taskRepository.create(userA.id, {
      title: "Task Within Window 2",
      priority: "medium",
      plannedProductDate: testProductDate,
    });

    const result = await aiPlanningService.generateDailyPlanningDraft(userA.id, {
      productDate: testProductDate,
      planningWindow: {
        startTime: windowStartStr,
        endTime: windowEndStr,
      },
      defaultTaskDurationMinutes: 30,
      provider: "mock",
    });

    assert.equal(result.success, true);
    const winStartMs = new Date(windowStartStr).getTime();
    const winEndMs = new Date(windowEndStr).getTime();

    for (const b of result.draft.proposedBlocks) {
      const bStartMs = new Date(b.startTime).getTime();
      const bEndMs = new Date(b.endTime).getTime();
      assert.ok(bStartMs >= winStartMs, `Block start ${b.startTime} must be >= window start ${windowStartStr}`);
      assert.ok(bEndMs <= winEndMs, `Block end ${b.endTime} must be <= window end ${windowEndStr}`);
    }

    // Clean up
    await taskRepository.delete(userA.id, task1.id);
    await taskRepository.delete(userA.id, task2.id);
  });

  it("7. Hallucination Guard: Unknown task or routine IDs from model are rejected", async () => {
    const mock = getAiProvider("mock");
    mock.setSimulateUnknownIds(true);

    const task = await taskRepository.create(userA.id, {
      title: "Legitimate Task",
      priority: "high",
      plannedProductDate: testProductDate,
    });

    const result = await aiPlanningService.generateDailyPlanningDraft(userA.id, {
      productDate: testProductDate,
      provider: "mock",
    });

    mock.reset();

    assert.equal(result.success, true);
    const fakeBlock = result.draft.proposedBlocks.find(
      (b) => b.targetId === "00000000-0000-0000-0000-000000000000"
    );
    assert.equal(fakeBlock, undefined, "Hallucinated ID must be rejected by deterministic scheduler");

    // Clean up
    await taskRepository.delete(userA.id, task.id);
  });

  it("8. Resilient Fallback: Provider timeouts and invalid JSON trigger deterministic fallback", async () => {
    const mock = getAiProvider("mock");

    const task = await taskRepository.create(userA.id, {
      title: "Resilient Fallback Task",
      priority: "high",
      plannedProductDate: testProductDate,
    });

    // Test 1: Invalid JSON
    mock.setSimulateInvalidJson(true);
    const resInvalid = await aiPlanningService.generateDailyPlanningDraft(userA.id, {
      productDate: testProductDate,
      provider: "mock",
    });
    mock.reset();

    assert.equal(resInvalid.success, true);
    assert.equal(resInvalid.draft.ai.provider, "deterministic-fallback");
    assert.equal(resInvalid.draft.ai.aiAssistanceAvailable, false);
    assert.ok(resInvalid.draft.proposedBlocks.length > 0, "Draft should still be produced deterministically");

    // Test 2: Timeout
    mock.setSimulateTimeout(true);
    const resTimeout = await aiPlanningService.generateDailyPlanningDraft(userA.id, {
      productDate: testProductDate,
      provider: "mock",
      timeoutMs: 10,
    });
    mock.reset();

    assert.equal(resTimeout.success, true);
    assert.equal(resTimeout.draft.ai.provider, "deterministic-fallback");
    assert.equal(resTimeout.draft.ai.aiAssistanceAvailable, false);
    assert.ok(resTimeout.draft.ai.fallbackReason.includes("timed out"));

    // Clean up
    await taskRepository.delete(userA.id, task.id);
  });

  it("9. Mock Provider: Works completely offline without Ollama", async () => {
    const task = await taskRepository.create(userA.id, {
      title: "Offline Mock Task",
      priority: "high",
      plannedProductDate: testProductDate,
    });

    const result = await aiPlanningService.generateDailyPlanningDraft(userA.id, {
      productDate: testProductDate,
      provider: "mock",
    });

    assert.equal(result.success, true);
    assert.equal(result.draft.ai.provider, "mock");
    assert.equal(result.draft.ai.aiAssistanceAvailable, true);
    assert.equal(result.draft.ai.fallbackReason, null);

    // Clean up
    await taskRepository.delete(userA.id, task.id);
  });

  it("10. Zero Mutation: Draft generation does NOT mutate ScheduleBlocks in database", async () => {
    const task = await taskRepository.create(userA.id, {
      title: "Zero Mutation Verification Task",
      priority: "high",
      plannedProductDate: testProductDate,
    });

    // Count blocks in DB before draft
    const blocksBefore = await scheduleBlockRepository.findByUserAndDate(userA.id, testProductDate);

    // Generate draft
    const result = await aiPlanningService.generateDailyPlanningDraft(userA.id, {
      productDate: testProductDate,
      provider: "mock",
    });

    assert.equal(result.success, true);
    assert.ok(result.draft.proposedBlocks.length > 0);

    // Count blocks in DB after draft
    const blocksAfter = await scheduleBlockRepository.findByUserAndDate(userA.id, testProductDate);

    assert.equal(
      blocksAfter.length,
      blocksBefore.length,
      "Draft generation must be strictly read-only and never create ScheduleBlocks in the database"
    );

    // Clean up
    await taskRepository.delete(userA.id, task.id);
  });

  it("11. Capacity & Timezone: Correctly reuses capacityEngine and user timezone", async () => {
    const result = await aiPlanningService.generateDailyPlanningDraft(userA.id, {
      productDate: testProductDate,
      provider: "mock",
    });

    assert.equal(result.success, true);
    assert.equal(result.draft.timezone, "America/New_York", "Draft must reflect user's IANA timezone");
    assert.ok(result.draft.capacity, "Draft must include capacity evaluation");
    assert.equal(typeof result.draft.capacity.threshold, "number");
    assert.equal(result.draft.capacity.threshold, 1.30, "Overload threshold must match capacityEngine standard (1.30)");
  });

  it("12. Model Configuration: Uses centralized default model qwen2.5-coder:7b", async () => {
    assert.equal(AI_CONFIG.ollama.defaultModel, "qwen2.5-coder:7b", "Centralized default model must be qwen2.5-coder:7b");
    assert.equal(AI_CONFIG.defaultProvider, "ollama", "Default provider must be ollama");

    const ollamaProv = getAiProvider("ollama");
    assert.equal(ollamaProv.model, "qwen2.5-coder:7b", "OllamaProvider must initialize with centralized default model");
  });

  it("13. Planning Window Validation: Rejects invalid or inverted planning windows with 400", async () => {
    // Inverted window: endTime <= startTime
    await assert.rejects(
      async () => {
        await aiPlanningService.generateDailyPlanningDraft(userA.id, {
          productDate: testProductDate,
          planningWindow: { startTime: "17:00", endTime: "09:00" },
          provider: "mock",
        });
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        assert.match(err.message, /endTime must be strictly after startTime/);
        return true;
      }
    );

    // Malformed window format
    await assert.rejects(
      async () => {
        await aiPlanningService.generateDailyPlanningDraft(userA.id, {
          productDate: testProductDate,
          planningWindow: { startTime: "not-a-valid-time", endTime: "17:00" },
          provider: "mock",
        });
      },
      (err) => {
        assert.equal(err.statusCode, 400);
        return true;
      }
    );
  });

  it("14. Deduplication & Hallucination: De-duplicates candidate IDs and filters unknown model IDs", async () => {
    const t1 = await taskRepository.create(userA.id, {
      title: "Dedup Task 1",
      priority: "high",
      plannedProductDate: testProductDate,
    });
    const t2 = await taskRepository.create(userA.id, {
      title: "Dedup Task 2",
      priority: "medium",
      plannedProductDate: testProductDate,
    });

    const customProvider = {
      async checkHealth() {
        return { available: true, model: "custom-mock" };
      },
      async planDailySchedule() {
        return {
          provider: "custom-mock",
          model: "custom-mock",
          recommendedOrder: [
            { targetId: t1.id, rationale: "First run" },
            { targetId: t1.id, rationale: "Duplicate run" },
            { targetId: "hallucinated_unknown_9999", rationale: "Hallucinated" },
            { targetId: t2.id, rationale: "Second task" },
          ],
          explanation: "Ordering with duplicate and hallucinated ID",
        };
      },
    };

    const result = await aiPlanningService.generateDailyPlanningDraft(
      userA.id,
      { productDate: testProductDate },
      customProvider
    );

    assert.equal(result.success, true);
    const proposedTask1 = result.draft.proposedBlocks.filter((b) => b.targetId === t1.id);
    const proposedTask2 = result.draft.proposedBlocks.filter((b) => b.targetId === t2.id);
    const proposedHallucinated = result.draft.proposedBlocks.filter(
      (b) => b.targetId === "hallucinated_unknown_9999"
    );

    assert.equal(proposedTask1.length, 1, "Candidate t1 must be scheduled at most once despite duplicate in AI order");
    assert.equal(proposedTask2.length, 1, "Candidate t2 must be scheduled once");
    assert.equal(proposedHallucinated.length, 0, "Hallucinated ID must never be scheduled");

    // Clean up
    await taskRepository.delete(userA.id, t1.id);
    await taskRepository.delete(userA.id, t2.id);
  });

  it("15. Provider Sanitization: Public controller ignores untrusted provider/model overrides in request body", async () => {
    let responseData = null;
    let responseStatusCode = null;

    const mockReq = {
      user: { id: userA.id },
      body: {
        productDate: testProductDate,
        provider: "untrusted_hosted_provider",
        model: "untrusted_cloud_model",
      },
    };

    const mockRes = {
      status(code) {
        responseStatusCode = code;
        return this;
      },
      json(data) {
        responseData = data;
        return this;
      },
    };

    await scheduleController.getAiDraft(mockReq, mockRes);

    assert.ok(responseData, "Controller should return a response");
    assert.equal(responseData.success, true);
    // The controller strips req.body.provider and req.body.model, so the draft provider is either "ollama" or "deterministic-fallback"
    assert.notEqual(
      responseData.draft.ai.provider,
      "untrusted_hosted_provider",
      "Client request body cannot override server provider"
    );
    assert.notEqual(
      responseData.draft.ai.model,
      "untrusted_cloud_model",
      "Client request body cannot override server model"
    );
    assert.ok(
      ["ollama", "deterministic-fallback"].includes(responseData.draft.ai.provider),
      "Provider must resolve strictly to server-configured provider or truthful fallback"
    );
  });

  it("16. Full Read-Only Audit: Draft generation does NOT mutate tasks, routines, occurrences, or schedule blocks", async () => {
    // 1. Snapshot counts before
    const tasksBefore = await taskRepository.findByUserId(userA.id);
    const routinesBefore = await routineRepository.findByUserId(userA.id);
    const occurrencesBefore = await routineOccurrenceRepository.findByUserAndDate(userA.id, testProductDate);
    const blocksBefore = await scheduleBlockRepository.findByUserAndDate(userA.id, testProductDate);

    // 2. Run planning draft
    const result = await aiPlanningService.generateDailyPlanningDraft(userA.id, {
      productDate: testProductDate,
      provider: "mock",
    });
    assert.equal(result.success, true);

    // 3. Snapshot counts after
    const tasksAfter = await taskRepository.findByUserId(userA.id);
    const routinesAfter = await routineRepository.findByUserId(userA.id);
    const occurrencesAfter = await routineOccurrenceRepository.findByUserAndDate(userA.id, testProductDate);
    const blocksAfter = await scheduleBlockRepository.findByUserAndDate(userA.id, testProductDate);

    assert.equal(tasksAfter.length, tasksBefore.length, "Zero mutation: tasks table unmodified");
    assert.equal(routinesAfter.length, routinesBefore.length, "Zero mutation: routines table unmodified");
    assert.equal(occurrencesAfter.length, occurrencesBefore.length, "Zero mutation: routine_occurrences table unmodified");
    assert.equal(blocksAfter.length, blocksBefore.length, "Zero mutation: schedule_blocks table unmodified");
  });
});

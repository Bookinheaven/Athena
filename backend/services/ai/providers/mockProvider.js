import { BaseAiProvider } from "./baseProvider.js";

export class MockProvider extends BaseAiProvider {
  constructor(options = {}) {
    super("mock");
    this.simulateTimeout = Boolean(options.simulateTimeout);
    this.simulateInvalidJson = Boolean(options.simulateInvalidJson);
    this.simulateUnknownIds = Boolean(options.simulateUnknownIds);
    this.simulateError = options.simulateError || null;
    this.customResponse = options.customResponse || null;
  }

  setSimulateTimeout(value) {
    this.simulateTimeout = Boolean(value);
    return this;
  }

  setSimulateInvalidJson(value) {
    this.simulateInvalidJson = Boolean(value);
    return this;
  }

  setSimulateUnknownIds(value) {
    this.simulateUnknownIds = Boolean(value);
    return this;
  }

  setSimulateError(err) {
    this.simulateError = err;
    return this;
  }

  setCustomResponse(response) {
    this.customResponse = response;
    return this;
  }

  reset() {
    this.simulateTimeout = false;
    this.simulateInvalidJson = false;
    this.simulateUnknownIds = false;
    this.simulateError = null;
    this.customResponse = null;
    return this;
  }

  async generatePlanningRecommendation(planningContext, options = {}) {
    if (this.simulateError) {
      throw (this.simulateError instanceof Error ? this.simulateError : new Error(String(this.simulateError)));
    }

    if (this.simulateTimeout) {
      const timeoutMs = options.timeoutMs || 50;
      await new Promise((resolve) => setTimeout(resolve, timeoutMs + 100));
      const err = new Error("Mock AI request timed out");
      err.name = "TimeoutError";
      throw err;
    }

    if (this.simulateInvalidJson) {
      return "INVALID_NON_OBJECT_STRING";
    }

    if (this.customResponse) {
      return this.customResponse;
    }

    // Default deterministic recommendation based on candidate prioritization
    const candidates = planningContext?.candidates || [];
    const recommendedOrder = [];

    // Separate routines and tasks
    const routines = candidates.filter((c) => c.targetType === "routine_occurrence");
    const tasks = candidates.filter((c) => c.targetType === "task");

    // 1. Place routines first (standard morning/evening routine anchors)
    for (const r of routines) {
      recommendedOrder.push({
        targetType: "routine_occurrence",
        targetId: r.id,
        rationale: `Routine anchored for consistent habit execution (${r.stepProgress || "pending steps"}).`,
      });
    }

    // 2. Sort tasks: High priority first, then Medium, then Low
    const priorityWeight = { high: 3, medium: 2, low: 1 };
    const sortedTasks = [...tasks].sort((a, b) => {
      const weightA = priorityWeight[a.priority] || 2;
      const weightB = priorityWeight[b.priority] || 2;
      if (weightB !== weightA) return weightB - weightA;
      // Overdue tasks placed before non-overdue
      if (a.isOverdue && !b.isOverdue) return -1;
      if (!a.isOverdue && b.isOverdue) return 1;
      return 0;
    });

    for (const t of sortedTasks) {
      let rationale = `Prioritized based on ${t.priority} priority.`;
      if (t.isOverdue) {
        rationale = `Urgent: Overdue since ${t.dueDate || t.plannedProductDate}. Scheduled in earliest available focus block.`;
      }
      recommendedOrder.push({
        targetType: "task",
        targetId: t.id,
        rationale,
      });
    }

    // If simulating unknown IDs, inject a hallucinated ID
    if (this.simulateUnknownIds) {
      recommendedOrder.unshift({
        targetType: "task",
        targetId: "00000000-0000-0000-0000-000000000000",
        rationale: "Hallucinated non-existent task recommendation.",
      });
    }

    return {
      recommendedOrder,
      overallReasoning: `Structured ${recommendedOrder.length} candidate items balancing routine anchors with priority execution.`,
    };
  }
}

export default MockProvider;

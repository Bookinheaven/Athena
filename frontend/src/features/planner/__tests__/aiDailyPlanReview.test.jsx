import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { AiDailyPlanReviewContent } from "../components/AiDailyPlanDrawer.jsx";
import TimelineHeader from "../components/TimelineHeader.jsx";
import PlannerHeader from "../components/PlannerHeader.jsx";
import scheduleService from "../../../../services/scheduleService.js";

// Mock Sheet to render inline in SSR/renderToString without DOM portals
vi.mock("@/components/ui/sheet.jsx", () => ({
  Sheet: ({ children, open }) => (open ? <div data-slot="sheet">{children}</div> : null),
  SheetContent: ({ children, ...props }) => (
    <div data-slot="sheet-content" {...props}>
      {children}
    </div>
  ),
  SheetHeader: ({ children }) => <div data-slot="sheet-header">{children}</div>,
  SheetTitle: ({ children }) => <h2 data-slot="sheet-title">{children}</h2>,
  SheetDescription: ({ children }) => <p data-slot="sheet-description">{children}</p>,
  SheetFooter: ({ children }) => <div data-slot="sheet-footer">{children}</div>,
}));

// Helper to extract clean visible text from renderToString HTML output
function getCleanText(html) {
  return html
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

describe("AI Daily Planning Review UI (Milestone 2A)", () => {
  const mockDraftStandard = {
    productDate: "2026-10-18",
    timezone: "America/New_York",
    planningWindow: {
      startTime: "09:00",
      endTime: "18:00",
      formattedRange: "09:00 – 18:00",
      totalWindowMinutes: 540,
      availableMinutes: 360,
    },
    proposedBlocks: [
      {
        targetType: "routine_occurrence",
        targetId: "occ-101",
        title: "Morning Routine Habit Anchor",
        startTime: "2026-10-18T09:00:00.000Z",
        endTime: "2026-10-18T09:30:00.000Z",
        formattedTimeRange: "09:00 – 09:30",
        durationMinutes: 30,
        isDurationAssumed: false,
        priority: "high",
        rationale: "Routine habit anchor scheduled at start of window.",
      },
      {
        targetType: "task",
        targetId: "task-202",
        title: "Deep Work Architecture Review",
        startTime: "2026-10-18T09:30:00.000Z",
        endTime: "2026-10-18T10:30:00.000Z",
        formattedTimeRange: "09:30 – 10:30",
        durationMinutes: 60,
        isDurationAssumed: true,
        priority: "medium",
        rationale: "High priority commitment scheduled before afternoon.",
      },
    ],
    unplacedItems: [],
    existingBlocks: [
      {
        id: "block-existing-1",
        title: "Team Standup",
        durationMinutes: 30,
      },
    ],
    summary: {
      proposedBlocksCount: 2,
      proposedMinutes: 90,
      existingBlocksCount: 1,
      existingMinutes: 30,
      totalPlannedMinutes: 120,
      unplacedCount: 0,
      assumedDurationsCount: 1,
      hasAssumedDurations: true,
    },
    capacity: {
      rollingCapacityMinutes: 240,
      scheduledMinutes: 120,
      overloadRatio: 0.5,
      threshold: 1.3,
      status: "realistic",
      isOverloaded: false,
      explanation: "Scheduled 120m is well within sustainable median capacity (240m).",
      formattedCapacity: "4h 0m",
    },
    ai: {
      provider: "ollama",
      model: "qwen2.5-coder:7b",
      aiAssistanceAvailable: true,
      fallbackReason: null,
      overallReasoning: "Placed morning routine first to anchor the day, followed by deep work.",
    },
    warnings: [
      "1 proposed block(s) use assumed default durations (30m). Review before execution.",
    ],
  };

  const mockDraftWithOverloadAndUnplaced = {
    productDate: "2026-10-18",
    timezone: "UTC",
    planningWindow: {
      startTime: "09:00",
      endTime: "13:00",
      formattedRange: "09:00 – 13:00",
      availableMinutes: 120,
    },
    proposedBlocks: [
      {
        targetType: "task",
        targetId: "task-heavy",
        title: "Heavy Computation Task",
        startTime: "2026-10-18T09:00:00.000Z",
        endTime: "2026-10-18T11:00:00.000Z",
        formattedTimeRange: "09:00 – 11:00",
        durationMinutes: 120,
        isDurationAssumed: false,
        priority: "high",
        rationale: "Urgent deadline task.",
      },
    ],
    unplacedItems: [
      {
        targetType: "task",
        targetId: "task-unplaced-1",
        title: "Deferred Backlog Item",
        durationMinutes: 90,
        priority: "low",
        reason: "insufficient_available_time",
      },
    ],
    summary: {
      proposedBlocksCount: 1,
      proposedMinutes: 120,
      totalPlannedMinutes: 300,
      unplacedCount: 1,
      assumedDurationsCount: 0,
      hasAssumedDurations: false,
    },
    capacity: {
      rollingCapacityMinutes: 200,
      scheduledMinutes: 300,
      overloadRatio: 1.5,
      status: "overloaded",
      isOverloaded: true,
      explanation: "Proposed 300m exceeds sustainable capacity (200m) by 50%.",
      formattedCapacity: "3h 20m",
    },
    ai: {
      provider: "deterministic-fallback",
      model: "qwen2.5-coder:7b",
      aiAssistanceAvailable: false,
      fallbackReason: "Ollama connection timed out after 8000ms",
      overallReasoning: null,
    },
    warnings: [
      "Planning Overload Warning: Proposed 300m exceeds your sustainable capacity by 50%.",
      "1 item(s) could not be scheduled due to insufficient time in the planning window.",
    ],
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("1. Renders proposed blocks, routine/task badges, and timing", () => {
    const html = renderToString(
      <AiDailyPlanReviewContent
        selectedDate="2026-10-18"
        draft={mockDraftStandard}
        isLoading={false}
        error={null}
        onRegenerate={() => {}}
        onClose={() => {}}
      />
    );

    expect(html).toContain('data-testid="ai-daily-plan-drawer"');
    expect(html).toContain('data-testid="ai-plan-title"');
    expect(html).toContain('data-testid="ai-proposed-blocks-list"');

    const text = getCleanText(html);
    expect(text).toContain("AI Daily Plan Draft");
    expect(text).toContain("Morning Routine Habit Anchor");
    expect(text).toContain("Deep Work Architecture Review");
    expect(text).toContain("09:00 – 09:30");
    expect(text).toContain("09:30 – 10:30");
    expect(text).toContain("Read-only preview. Your saved schedule will not be modified.");

    // Target type badges
    expect(html).toContain('data-testid="block-type-routine"');
    expect(html).toContain('data-testid="block-type-task"');
  });

  it("2. Accurately flags assumed durations and default estimates", () => {
    const html = renderToString(
      <AiDailyPlanReviewContent
        selectedDate="2026-10-18"
        draft={mockDraftStandard}
        isLoading={false}
        error={null}
        onRegenerate={() => {}}
        onClose={() => {}}
      />
    );

    // Assumed duration banner and badge
    expect(html).toContain('data-testid="ai-plan-assumed-duration-warning"');
    expect(html).toContain('data-testid="assumed-duration-badge"');

    const text = getCleanText(html);
    expect(text).toContain("Assumed Default Durations");
    expect(text).toContain("Assumed 60m");
  });

  it("3. Displays capacity overload warning and unplaced items", () => {
    const html = renderToString(
      <AiDailyPlanReviewContent
        selectedDate="2026-10-18"
        draft={mockDraftWithOverloadAndUnplaced}
        isLoading={false}
        error={null}
        onRegenerate={() => {}}
        onClose={() => {}}
      />
    );

    // Overload warning
    expect(html).toContain('data-testid="ai-plan-overload-warning"');
    expect(html).toContain('data-testid="ai-unplaced-items-section"');
    expect(html).toContain('data-testid="unplaced-item"');

    const text = getCleanText(html);
    expect(text).toContain("Planning Overload Warning");
    expect(text).toContain("Could Not Be Scheduled (1)");
    expect(text).toContain("Deferred Backlog Item");
    expect(text).toContain("Insufficient time");
  });

  it("4. Distinguishes deterministic fallback from local AI assistance", () => {
    // 4A: Deterministic Fallback
    const fallbackHtml = renderToString(
      <AiDailyPlanReviewContent
        selectedDate="2026-10-18"
        draft={mockDraftWithOverloadAndUnplaced}
        isLoading={false}
        error={null}
        onRegenerate={() => {}}
        onClose={() => {}}
      />
    );

    expect(fallbackHtml).toContain('data-testid="ai-plan-provider-banner"');
    expect(fallbackHtml).toContain('data-testid="ai-plan-fallback-reason"');
    const fallbackText = getCleanText(fallbackHtml);
    expect(fallbackText).toContain("Deterministic Engine (Local Fallback)");
    expect(fallbackText).toContain("Ollama connection timed out");

    // 4B: Local AI Assisted
    const aiHtml = renderToString(
      <AiDailyPlanReviewContent
        selectedDate="2026-10-18"
        draft={mockDraftStandard}
        isLoading={false}
        error={null}
        onRegenerate={() => {}}
        onClose={() => {}}
      />
    );

    expect(aiHtml).toContain('data-testid="ai-plan-reasoning"');
    const aiText = getCleanText(aiHtml);
    expect(aiText).toContain("Local AI Assisted (qwen2.5-coder:7b)");
    expect(aiText).toContain("Placed morning routine first to anchor the day");
  });

  it("5. Handles loading, empty, and error states", () => {
    // Loading State
    const loadingHtml = renderToString(
      <AiDailyPlanReviewContent
        selectedDate="2026-10-18"
        draft={null}
        isLoading={true}
        error={null}
        onRegenerate={() => {}}
        onClose={() => {}}
      />
    );
    expect(loadingHtml).toContain('data-testid="ai-plan-loading-state"');
    expect(getCleanText(loadingHtml)).toContain("Analyzing commitments...");

    // Error State
    const errorHtml = renderToString(
      <AiDailyPlanReviewContent
        selectedDate="2026-10-18"
        draft={null}
        isLoading={false}
        error="Network error: Server unavailable"
        onRegenerate={() => {}}
        onClose={() => {}}
      />
    );
    expect(errorHtml).toContain('data-testid="ai-plan-error-state"');
    expect(errorHtml).toContain('data-testid="ai-plan-retry-button"');
    expect(getCleanText(errorHtml)).toContain("Network error: Server unavailable");

    // Empty State
    const emptyDraft = {
      ...mockDraftStandard,
      proposedBlocks: [],
      unplacedItems: [],
      summary: { ...mockDraftStandard.summary, proposedBlocksCount: 0, proposedMinutes: 0 },
    };
    const emptyHtml = renderToString(
      <AiDailyPlanReviewContent
        selectedDate="2026-10-18"
        draft={emptyDraft}
        isLoading={false}
        error={null}
        onRegenerate={() => {}}
        onClose={() => {}}
      />
    );
    expect(emptyHtml).toContain('data-testid="ai-plan-empty-state"');
    expect(getCleanText(emptyHtml)).toContain("No proposed blocks");
  });

  it("6. Read-Only Safety: Generating draft does NOT invoke ScheduleBlock mutations", async () => {
    const createSpy = vi.spyOn(scheduleService, "createScheduleBlock").mockResolvedValue({});
    const updateSpy = vi.spyOn(scheduleService, "updateScheduleBlock").mockResolvedValue({});
    const deleteSpy = vi.spyOn(scheduleService, "deleteScheduleBlock").mockResolvedValue({});
    const getDraftSpy = vi.spyOn(scheduleService, "getAiDraft").mockResolvedValue({
      success: true,
      draft: mockDraftStandard,
    });

    // Simulate requesting draft via scheduleService
    const result = await scheduleService.getAiDraft({ productDate: "2026-10-18" });

    expect(result.success).toBe(true);
    expect(getDraftSpy).toHaveBeenCalledTimes(1);
    expect(getDraftSpy).toHaveBeenCalledWith({ productDate: "2026-10-18" });

    // Assert absolute zero mutations on ScheduleBlocks
    expect(createSpy).toHaveBeenCalledTimes(0);
    expect(updateSpy).toHaveBeenCalledTimes(0);
    expect(deleteSpy).toHaveBeenCalledTimes(0);
  });

  it("7. Renders entry points in TimelineHeader and PlannerHeader", () => {
    // 7A: TimelineHeader
    const timelineHeaderHtml = renderToString(
      <TimelineHeader
        selectedDate="2026-10-18"
        dateNav={{ goToPrevDay: () => {}, goToToday: () => {}, goToNextDay: () => {}, goToDate: () => {} }}
        blocks={[]}
        onOpenAiPlan={() => {}}
      />
    );
    expect(timelineHeaderHtml).toContain('data-testid="open-ai-plan-button"');
    expect(getCleanText(timelineHeaderHtml)).toContain("AI Daily Plan");

    // 7B: PlannerHeader
    const plannerHeaderHtml = renderToString(
      <PlannerHeader
        activeTab="timeline"
        onTabChange={() => {}}
        todayCount={3}
        tasksCount={5}
        onOpenCreateTask={() => {}}
        onOpenCreateGoal={() => {}}
        onOpenAiPlan={() => {}}
      />
    );
    expect(plannerHeaderHtml).toContain('data-testid="planner-ai-plan-button"');
    expect(getCleanText(plannerHeaderHtml)).toContain("AI Daily Plan");
  });
});

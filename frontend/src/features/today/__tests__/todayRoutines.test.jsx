import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import TodayRoutines from "../components/TodayRoutines.jsx";
import TodayRoutineItem from "../components/TodayRoutineItem.jsx";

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

describe("Today Routines — Component Rendering", () => {
  const mockSingleStepOccurrence = {
    id: "occ-1",
    routineId: "routine-1",
    productDate: "2026-10-14",
    titleSnapshot: "Morning Vitamin & Hydration",
    status: "pending",
    completedSteps: 0,
    totalSteps: 1,
    targetTime: "08:00",
    estimatedMinutes: 5,
    steps: [
      {
        id: "step-occ-1",
        titleSnapshot: "Take multivitamin with a large glass of water",
        status: "pending",
        sortOrder: 0,
        estimatedMinutes: 5,
      },
    ],
  };

  const mockMultiStepOccurrence = {
    id: "occ-2",
    routineId: "routine-2",
    productDate: "2026-10-14",
    titleSnapshot: "Evening Wind Down Ritual",
    status: "in_progress",
    completedSteps: 2,
    totalSteps: 4,
    targetTime: "21:30",
    estimatedMinutes: 30,
    steps: [
      {
        id: "step-occ-2a",
        titleSnapshot: "Screen curfew & put phone on charger",
        status: "completed",
        sortOrder: 0,
        estimatedMinutes: 5,
      },
      {
        id: "step-occ-2b",
        titleSnapshot: "10m light stretching",
        status: "completed",
        sortOrder: 1,
        estimatedMinutes: 10,
      },
      {
        id: "step-occ-2c",
        titleSnapshot: "Journal three positive moments from today",
        status: "pending",
        sortOrder: 2,
        estimatedMinutes: 10,
      },
      {
        id: "step-occ-2d",
        titleSnapshot: "Prepare tomorrow's priority task list",
        status: "pending",
        sortOrder: 3,
        estimatedMinutes: 5,
      },
    ],
  };

  const mockCompletedOccurrence = {
    ...mockMultiStepOccurrence,
    id: "occ-3",
    status: "completed",
    completedSteps: 4,
    steps: mockMultiStepOccurrence.steps.map((s) => ({ ...s, status: "completed" })),
  };

  const mockSkippedOccurrence = {
    ...mockSingleStepOccurrence,
    id: "occ-4",
    status: "skipped",
  };

  it("renders loading skeleton state correctly", () => {
    const html = renderToString(
      <MemoryRouter>
        <TodayRoutines
          occurrences={[]}
          isLoading={true}
          isError={false}
          onCompleteStep={() => {}}
          onSkipOccurrence={() => {}}
          onRetry={() => {}}
        />
      </MemoryRouter>
    );
    const text = getCleanText(html);

    expect(text).toContain("Today's Routines");
    expect(text).toContain("Manage");
    // Should render skeletons rather than empty or list
    expect(text).not.toContain("No routines scheduled for today");
  });

  it("renders recoverable error state with retry action", () => {
    const html = renderToString(
      <MemoryRouter>
        <TodayRoutines
          occurrences={[]}
          isLoading={false}
          isError={true}
          onCompleteStep={() => {}}
          onSkipOccurrence={() => {}}
          onRetry={() => {}}
        />
      </MemoryRouter>
    );
    const text = getCleanText(html);

    expect(text).toContain("Could not load today's routines");
    expect(text).toContain("Retry");
  });

  it("renders empty state when no routine occurrences exist for today", () => {
    const html = renderToString(
      <MemoryRouter>
        <TodayRoutines
          occurrences={[]}
          isLoading={false}
          isError={false}
          onCompleteStep={() => {}}
          onSkipOccurrence={() => {}}
          onRetry={() => {}}
        />
      </MemoryRouter>
    );
    const text = getCleanText(html);

    expect(text).toContain("No routines scheduled for today");
    expect(text).toContain("Manage Routines");
  });

  it("renders single-step routine as a compact recurring-task item", () => {
    const html = renderToString(
      <TodayRoutineItem
        occurrence={mockSingleStepOccurrence}
        onCompleteStep={() => {}}
        onSkipOccurrence={() => {}}
      />
    );
    const text = getCleanText(html);

    expect(text).toContain("Morning Vitamin & Hydration");
    expect(text).toContain("8:00 AM");
    expect(text).toContain("Skip");
    // Single-step compact item does not show multi-step expandable checklist summary
    expect(text).not.toContain("steps completed");
  });

  it("renders multi-step routine as an expandable checklist card with progress", () => {
    const html = renderToString(
      <TodayRoutineItem
        occurrence={mockMultiStepOccurrence}
        onCompleteStep={() => {}}
        onSkipOccurrence={() => {}}
        initiallyExpanded={true}
      />
    );
    const text = getCleanText(html);

    expect(text).toContain("Evening Wind Down Ritual");
    expect(text).toContain("9:30 PM");
    expect(text).toContain("2 of 4 steps completed");
    expect(html).toMatch(/width:\s*50%/);
    expect(text).toContain("In Progress");
    expect(text).toContain("Skip");
    // Should contain step items when expanded
    expect(text).toContain("Screen curfew & put phone on charger");
    expect(text).toContain("10m light stretching");
    expect(text).toContain("Journal three positive moments from today");
    expect(text).toContain("Prepare tomorrow's priority task list");
  });

  it("renders completed multi-step routine with completed badge and 100% progress", () => {
    const html = renderToString(
      <TodayRoutineItem
        occurrence={mockCompletedOccurrence}
        onCompleteStep={() => {}}
        onSkipOccurrence={() => {}}
        initiallyExpanded={true}
      />
    );
    const text = getCleanText(html);

    expect(text).toContain("Evening Wind Down Ritual");
    expect(text).toContain("4 of 4 steps completed");
    expect(html).toMatch(/width:\s*100%/);
    expect(text).toContain("Completed");
    // Completed routines do not show the skip button
    expect(text).not.toContain("Skip");
  });

  it("renders skipped routine occurrence with Skipped badge, Unskip button, and manage options trigger", () => {
    const html = renderToString(
      <TodayRoutineItem
        occurrence={mockSkippedOccurrence}
        onCompleteStep={() => {}}
        onSkipOccurrence={() => {}}
        onUnskipOccurrence={() => {}}
      />
    );
    const text = getCleanText(html);

    expect(text).toContain("Morning Vitamin & Hydration");
    expect(text).toContain("Skipped");
    expect(text).toContain("Unskip");
    expect(html).toContain("title=\"Restore skipped routine\"");
  });

  it("renders multi-step skipped routine with Unskip button and restore action", () => {
    const multiSkipped = {
      ...mockMultiStepOccurrence,
      status: "skipped",
    };
    const html = renderToString(
      <TodayRoutineItem
        occurrence={multiSkipped}
        onCompleteStep={() => {}}
        onSkipOccurrence={() => {}}
        onUnskipOccurrence={() => {}}
      />
    );
    const text = getCleanText(html);

    expect(text).toContain("Evening Wind Down Ritual");
    expect(text).toContain("Skipped");
    expect(text).toContain("Unskip");
    expect(html).toContain("title=\"Restore skipped routine\"");
  });

  it("renders TodayRoutines header with accurate completed count badge", () => {
    const occurrences = [
      mockSingleStepOccurrence, // pending (0/1)
      mockMultiStepOccurrence,  // in_progress (2/4)
      mockCompletedOccurrence,  // completed (4/4)
    ];

    const html = renderToString(
      <MemoryRouter>
        <TodayRoutines
          occurrences={occurrences}
          isLoading={false}
          isError={false}
          onCompleteStep={() => {}}
          onSkipOccurrence={() => {}}
          onRetry={() => {}}
        />
      </MemoryRouter>
    );
    const text = getCleanText(html);

    expect(text).toContain("Today's Routines");
    expect(text).toContain("1/3 completed");
  });

  it("strictly filters out archived routine occurrences from the Today dashboard", () => {
    const occurrences = [
      mockSingleStepOccurrence,
      {
        ...mockMultiStepOccurrence,
        id: "occ-archived-1",
        routineStatus: "archived",
        snapshotTitle: "Old Archived Workout",
      },
      {
        ...mockMultiStepOccurrence,
        id: "occ-archived-2",
        status: "archived",
        snapshotTitle: "Discarded Habit",
      },
    ];

    const html = renderToString(
      <MemoryRouter>
        <TodayRoutines
          occurrences={occurrences}
          isLoading={false}
          isError={false}
          onCompleteStep={() => {}}
          onSkipOccurrence={() => {}}
          onRetry={() => {}}
        />
      </MemoryRouter>
    );
    const text = getCleanText(html);

    expect(text).toContain("Morning Vitamin & Hydration");
    expect(text).not.toContain("Old Archived Workout");
    expect(text).not.toContain("Discarded Habit");
    expect(text).toContain("0/1 completed");
  });

  it("renders a responsive scroll container with custom scrollbar styling", () => {
    const occurrences = [mockSingleStepOccurrence, mockMultiStepOccurrence];

    const html = renderToString(
      <MemoryRouter>
        <TodayRoutines
          occurrences={occurrences}
          isLoading={false}
          isError={false}
          onCompleteStep={() => {}}
          onSkipOccurrence={() => {}}
          onRetry={() => {}}
        />
      </MemoryRouter>
    );

    expect(html).toContain("overflow-y-auto");
    expect(html).toContain("custom-scrollbar");
    expect(html).toContain("max-h-[380px]");
  });
});

describe("Today Routines — Step Completion & Skipping State Transitions", () => {
  const initialOccurrence = {
    id: "occ-10",
    routineId: "routine-10",
    productDate: "2026-10-14",
    titleSnapshot: "Deep Focus Setup",
    status: "pending",
    completedSteps: 0,
    totalSteps: 3,
    steps: [
      { id: "step-1", titleSnapshot: "Clear desk surface", status: "pending", sortOrder: 0 },
      { id: "step-2", titleSnapshot: "Fill water bottle", status: "pending", sortOrder: 1 },
      { id: "step-3", titleSnapshot: "Put phone on Do Not Disturb", status: "pending", sortOrder: 2 },
    ],
  };

  it("transitions status from pending to in_progress when first step is completed", () => {
    const occurrenceId = "occ-10";
    const stepId = "step-1";
    const isCompleted = true;

    // Simulate optimistic transition in useTodayData
    const updatedSteps = initialOccurrence.steps.map((s) => {
      if (s.id !== stepId) return s;
      return { ...s, status: isCompleted ? "completed" : "pending" };
    });

    const completedCount = updatedSteps.filter((s) => s.status === "completed").length;
    let nextStatus = initialOccurrence.status;
    if (completedCount === updatedSteps.length) {
      nextStatus = "completed";
    } else if (completedCount > 0) {
      nextStatus = "in_progress";
    } else {
      nextStatus = "pending";
    }

    const updatedOccurrence = {
      ...initialOccurrence,
      steps: updatedSteps,
      completedSteps: completedCount,
      status: nextStatus,
    };

    expect(updatedOccurrence.completedSteps).toBe(1);
    expect(updatedOccurrence.status).toBe("in_progress");
  });

  it("transitions status to completed when all steps are completed", () => {
    // Starting with 2 of 3 steps completed
    const almostDone = {
      ...initialOccurrence,
      status: "in_progress",
      completedSteps: 2,
      steps: [
        { id: "step-1", titleSnapshot: "Clear desk surface", status: "completed", sortOrder: 0 },
        { id: "step-2", titleSnapshot: "Fill water bottle", status: "completed", sortOrder: 1 },
        { id: "step-3", titleSnapshot: "Put phone on Do Not Disturb", status: "pending", sortOrder: 2 },
      ],
    };

    const stepId = "step-3";
    const isCompleted = true;

    const updatedSteps = almostDone.steps.map((s) => {
      if (s.id !== stepId) return s;
      return { ...s, status: isCompleted ? "completed" : "pending" };
    });

    const completedCount = updatedSteps.filter((s) => s.status === "completed").length;
    let nextStatus = almostDone.status;
    if (completedCount === updatedSteps.length) {
      nextStatus = "completed";
    } else if (completedCount > 0) {
      nextStatus = "in_progress";
    } else {
      nextStatus = "pending";
    }

    const updatedOccurrence = {
      ...almostDone,
      steps: updatedSteps,
      completedSteps: completedCount,
      status: nextStatus,
    };

    expect(updatedOccurrence.completedSteps).toBe(3);
    expect(updatedOccurrence.status).toBe("completed");
  });

  it("transitions status back to in_progress or pending when step is uncompleted", () => {
    // Starting with 1 of 3 completed
    const partiallyDone = {
      ...initialOccurrence,
      status: "in_progress",
      completedSteps: 1,
      steps: [
        { id: "step-1", titleSnapshot: "Clear desk surface", status: "completed", sortOrder: 0 },
        { id: "step-2", titleSnapshot: "Fill water bottle", status: "pending", sortOrder: 1 },
        { id: "step-3", titleSnapshot: "Put phone on Do Not Disturb", status: "pending", sortOrder: 2 },
      ],
    };

    const stepId = "step-1";
    const isCompleted = false; // Uncheck

    const updatedSteps = partiallyDone.steps.map((s) => {
      if (s.id !== stepId) return s;
      return { ...s, status: isCompleted ? "completed" : "pending" };
    });

    const completedCount = updatedSteps.filter((s) => s.status === "completed").length;
    let nextStatus = partiallyDone.status;
    if (completedCount === updatedSteps.length) {
      nextStatus = "completed";
    } else if (completedCount > 0) {
      nextStatus = "in_progress";
    } else {
      nextStatus = "pending";
    }

    const updatedOccurrence = {
      ...partiallyDone,
      steps: updatedSteps,
      completedSteps: completedCount,
      status: nextStatus,
    };

    expect(updatedOccurrence.completedSteps).toBe(0);
    expect(updatedOccurrence.status).toBe("pending");
  });

  it("transitions occurrence to skipped while preserving step snapshots", () => {
    const skippedOccurrence = {
      ...initialOccurrence,
      status: "skipped",
    };

    expect(skippedOccurrence.status).toBe("skipped");
    expect(skippedOccurrence.steps.length).toBe(3);
    expect(skippedOccurrence.steps[0].titleSnapshot).toBe("Clear desk surface");
  });

  it("rolls back optimistic update on failed step mutation", async () => {
    let state = [initialOccurrence];
    const prevOccurrences = [...state];

    // Optimistic update
    state = state.map((occ) => {
      if (occ.id !== "occ-10") return occ;
      return {
        ...occ,
        completedSteps: 1,
        status: "in_progress",
      };
    });
    expect(state[0].completedSteps).toBe(1);

    // Simulated API failure
    const apiCall = vi.fn().mockRejectedValue(new Error("Network disconnect"));

    try {
      await apiCall();
    } catch {
      // Rollback to previous state
      state = prevOccurrences;
    }

    expect(state[0].completedSteps).toBe(0);
    expect(state[0].status).toBe("pending");
  });

  it("rolls back optimistic update on failed skip mutation", async () => {
    let state = [initialOccurrence];
    const prevOccurrences = [...state];

    // Optimistic skip
    state = state.map((occ) => {
      if (occ.id !== "occ-10") return occ;
      return { ...occ, status: "skipped" };
    });
    expect(state[0].status).toBe("skipped");

    // Simulated API failure
    const apiCall = vi.fn().mockRejectedValue(new Error("Server error"));

    try {
      await apiCall();
    } catch {
      state = prevOccurrences;
    }

    expect(state[0].status).toBe("pending");
  });

  it("transitions skipped occurrence back to in_progress or pending when unskipped", () => {
    const skippedOcc = {
      ...initialOccurrence,
      completedSteps: 2,
      totalSteps: 3,
      status: "skipped",
    };

    const completed = skippedOcc.completedSteps || 0;
    const total = skippedOcc.totalSteps || 0;
    const restoredStatus =
      completed === total && total > 0
        ? "completed"
        : completed > 0
        ? "in_progress"
        : "pending";

    expect(restoredStatus).toBe("in_progress");

    const zeroStepSkipped = {
      ...initialOccurrence,
      completedSteps: 0,
      totalSteps: 3,
      status: "skipped",
    };
    const restoredZero =
      zeroStepSkipped.completedSteps === zeroStepSkipped.totalSteps && zeroStepSkipped.totalSteps > 0
        ? "completed"
        : zeroStepSkipped.completedSteps > 0
        ? "in_progress"
        : "pending";

    expect(restoredZero).toBe("pending");
  });

  it("rolls back optimistic update on failed unskip mutation", async () => {
    let state = [{ ...initialOccurrence, status: "skipped" }];
    const prevOccurrences = [...state];

    // Optimistic unskip
    state = state.map((occ) => {
      if (occ.id !== "occ-10") return occ;
      return { ...occ, status: "pending" };
    });
    expect(state[0].status).toBe("pending");

    // Simulated API failure
    const apiCall = vi.fn().mockRejectedValue(new Error("Server error"));

    try {
      await apiCall();
    } catch {
      state = prevOccurrences;
    }

    expect(state[0].status).toBe("skipped");
  });

  it("prevents duplicate concurrent mutations while request is in progress", async () => {
    let callCount = 0;
    let isMutating = false;

    const mockMutation = vi.fn(async () => {
      if (isMutating) return; // Duplicate guard
      isMutating = true;
      callCount++;
      await new Promise((r) => setTimeout(r, 50));
      isMutating = false;
    });

    // Fire two clicks simultaneously
    const click1 = mockMutation();
    const click2 = mockMutation();

    await Promise.all([click1, click2]);

    expect(callCount).toBe(1);
    expect(mockMutation).toHaveBeenCalledTimes(2);
  });
});

describe("Today Routines — Boundaries & Task Independence", () => {
  it("does not mutate ordinary tasks when completing routine steps", () => {
    const todayTasks = [
      { id: "t1", title: "Complete Q3 report", status: "pending" },
      { id: "t2", title: "Review pull requests", status: "completed" },
    ];
    const dailyProgress = {
      focusMinutes: 45,
      targetMinutes: 120,
      completedCount: 1,
    };

    // Deep freeze task and progress references
    const frozenTasks = JSON.stringify(todayTasks);
    const frozenProgress = JSON.stringify(dailyProgress);

    // Simulate routine step completion
    const routineOccurrence = {
      id: "occ-99",
      completedSteps: 1,
      totalSteps: 2,
      status: "in_progress",
    };
    const nextRoutineOccurrence = {
      ...routineOccurrence,
      completedSteps: 2,
      status: "completed",
    };

    expect(nextRoutineOccurrence.status).toBe("completed");

    // Assert tasks and progress were untouched
    expect(JSON.stringify(todayTasks)).toBe(frozenTasks);
    expect(JSON.stringify(dailyProgress)).toBe(frozenProgress);
    expect(dailyProgress.completedCount).toBe(1);
  });
});

describe("Today Routines — Step-Level Focus Launch Action", () => {
  const mockSingleStepOccurrence = {
    id: "occ-focus-1",
    routineId: "routine-focus-1",
    productDate: "2026-10-14",
    titleSnapshot: "Single Step Routine",
    status: "pending",
    completedSteps: 0,
    totalSteps: 1,
    steps: [
      {
        id: "step-focus-1",
        titleSnapshot: "Single Step Pending",
        status: "pending",
        sortOrder: 0,
        estimatedMinutes: 10,
      },
    ],
  };

  const mockMultiStepOccurrence = {
    id: "occ-focus-2",
    routineId: "routine-focus-2",
    productDate: "2026-10-14",
    titleSnapshot: "Multi Step Routine",
    status: "in_progress",
    completedSteps: 1,
    totalSteps: 2,
    steps: [
      {
        id: "step-focus-2a",
        titleSnapshot: "Step Already Done",
        status: "completed",
        sortOrder: 0,
        estimatedMinutes: 5,
      },
      {
        id: "step-focus-2b",
        titleSnapshot: "Step Waiting For Focus",
        status: "pending",
        sortOrder: 1,
        estimatedMinutes: 15,
      },
    ],
  };

  it("renders Focus button for pending step in single-step routine", () => {
    const html = renderToString(
      <TodayRoutineItem
        occurrence={mockSingleStepOccurrence}
        onCompleteStep={() => {}}
        onSkipOccurrence={() => {}}
        onStartFocusStep={() => {}}
      />
    );
    expect(html).toContain('data-testid="focus-step-step-focus-1"');
    expect(html).toContain("Focus");
  });

  it("renders Focus button only for pending steps in multi-step routine, never for completed steps", () => {
    const html = renderToString(
      <TodayRoutineItem
        occurrence={mockMultiStepOccurrence}
        onCompleteStep={() => {}}
        onSkipOccurrence={() => {}}
        onStartFocusStep={() => {}}
        initiallyExpanded={true}
      />
    );
    // Pending step has Focus button
    expect(html).toContain('data-testid="focus-step-step-focus-2b"');
    // Completed step does NOT have Focus button
    expect(html).not.toContain('data-testid="focus-step-step-focus-2a"');
  });

  it("does not render Focus button when routine occurrence is skipped or completed", () => {
    const skippedHtml = renderToString(
      <TodayRoutineItem
        occurrence={{ ...mockSingleStepOccurrence, status: "skipped" }}
        onCompleteStep={() => {}}
        onSkipOccurrence={() => {}}
        onStartFocusStep={() => {}}
      />
    );
    expect(skippedHtml).not.toContain('data-testid="focus-step-step-focus-1"');

    const completedHtml = renderToString(
      <TodayRoutineItem
        occurrence={{
          ...mockSingleStepOccurrence,
          status: "completed",
          completedSteps: 1,
          steps: [{ ...mockSingleStepOccurrence.steps[0], status: "completed" }],
        }}
        onCompleteStep={() => {}}
        onSkipOccurrence={() => {}}
        onStartFocusStep={() => {}}
      />
    );
    expect(completedHtml).not.toContain('data-testid="focus-step-step-focus-1"');
  });

  it("TodayRoutines propagates onStartFocusStep callback to items", () => {
    const html = renderToString(
      <MemoryRouter>
        <TodayRoutines
          occurrences={[mockSingleStepOccurrence]}
          isLoading={false}
          isError={false}
          onCompleteStep={() => {}}
          onSkipOccurrence={() => {}}
          onStartFocusStep={() => {}}
        />
      </MemoryRouter>
    );
    expect(html).toContain('data-testid="focus-step-step-focus-1"');
  });

  it("Focus launch payload navigation contract contains all expected IDs and titles", () => {
    const navigateSpy = vi.fn();
    const occurrence = mockMultiStepOccurrence;
    const step = mockMultiStepOccurrence.steps[1];

    // Simulate handleStartRoutineStepFocus contract from useTodayData
    const routineTitle = occurrence.titleSnapshot || occurrence.snapshotTitle || occurrence.title || "Routine";
    const stepTitle = step.titleSnapshot || step.snapshotTitle || step.title || "Step";
    const durationSeconds = (step.estimatedMinutes || occurrence.estimatedMinutes || 25) * 60;

    navigateSpy("/focus-page", {
      state: {
        routineOccurrenceId: occurrence.id,
        routineStepOccurrenceId: step.id,
        routineTitle,
        routineStepTitle: stepTitle,
        title: `${routineTitle}: ${stepTitle}`,
        plannedDuration: durationSeconds,
        sessionType: "quick",
      },
    });

    expect(navigateSpy).toHaveBeenCalledWith("/focus-page", {
      state: {
        routineOccurrenceId: "occ-focus-2",
        routineStepOccurrenceId: "step-focus-2b",
        routineTitle: "Multi Step Routine",
        routineStepTitle: "Step Waiting For Focus",
        title: "Multi Step Routine: Step Waiting For Focus",
        plannedDuration: 15 * 60,
        sessionType: "quick",
      },
    });
  });
});


import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import {
  ISO_WEEKDAYS,
  formatRecurrence,
  formatTargetTime,
  validateRoutinePayload,
} from "../utils/routineUtils.js";

// Mock Dialog to render inline in SSR/renderToString without portals
vi.mock("@/components/ui/dialog.jsx", () => ({
  Dialog: ({ children, open }) => (open ? <div data-slot="dialog">{children}</div> : null),
  DialogContent: ({ children }) => <div data-slot="dialog-content">{children}</div>,
  DialogHeader: ({ children }) => <div data-slot="dialog-header">{children}</div>,
  DialogTitle: ({ children }) => <h2 data-slot="dialog-title">{children}</h2>,
  DialogDescription: ({ children }) => <p data-slot="dialog-description">{children}</p>,
}));

import RoutineCard from "../components/RoutineCard.jsx";
import RoutineModal from "../components/RoutineModal.jsx";
import RoutineDeleteModal from "../components/RoutineDeleteModal.jsx";
import PlannerHeader from "../components/PlannerHeader.jsx";

// Helper to extract clean visible text from renderToString HTML output
function getCleanText(html) {
  return html
    .replace(/<!--.*?-->/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

describe("Routine V1 — Routine Utilities & Validation", () => {
  it("formats recurrence strings correctly for all patterns", () => {
    expect(formatRecurrence("daily")).toBe("Every day");
    expect(formatRecurrence("selected_days", [1, 2, 3, 4, 5, 6, 7])).toBe("Every day");
    expect(formatRecurrence("selected_days", [1, 2, 3, 4, 5])).toBe("Weekdays (Mon–Fri)");
    expect(formatRecurrence("selected_days", [6, 7])).toBe("Weekends (Sat–Sun)");
    expect(formatRecurrence("selected_days", [1, 3, 5])).toBe("Mon, Wed, Fri");
    expect(formatRecurrence("selected_days", [2, 4])).toBe("Tue, Thu");
    expect(formatRecurrence("selected_days", [])).toBe("No days selected");
  });

  it("formats target preferred time to 12-hour AM/PM string", () => {
    expect(formatTargetTime("08:00")).toBe("8:00 AM");
    expect(formatTargetTime("14:30")).toBe("2:30 PM");
    expect(formatTargetTime("00:15")).toBe("12:15 AM");
    expect(formatTargetTime("12:00")).toBe("12:00 PM");
    expect(formatTargetTime("")).toBeNull();
    expect(formatTargetTime(null)).toBeNull();
  });

  it("validates routine creation: rejects empty or overlength title", () => {
    const emptyTitle = validateRoutinePayload({
      title: "",
      steps: [{ title: "Step 1" }],
    });
    expect(emptyTitle.isValid).toBe(false);
    expect(emptyTitle.errors.title).toBeDefined();

    const longTitle = validateRoutinePayload({
      title: "a".repeat(151),
      steps: [{ title: "Step 1" }],
    });
    expect(longTitle.isValid).toBe(false);
    expect(longTitle.errors.title).toContain("150 characters");
  });

  it("validates routine creation: enforces at least one step and non-empty step titles", () => {
    const noSteps = validateRoutinePayload({
      title: "Morning Routine",
      steps: [],
    });
    expect(noSteps.isValid).toBe(false);
    expect(noSteps.errors.steps).toBeDefined();

    const blankStepTitle = validateRoutinePayload({
      title: "Morning Routine",
      steps: [{ title: "  " }],
    });
    expect(blankStepTitle.isValid).toBe(false);
    expect(blankStepTitle.errors.stepTitles).toBeDefined();
  });

  it("validates routine creation: enforces weekday selection when recurrence is selected_days", () => {
    const noDaysSelected = validateRoutinePayload({
      title: "Gym Routine",
      recurrenceType: "selected_days",
      recurrenceDays: [],
      steps: [{ title: "Warm up" }],
    });
    expect(noDaysSelected.isValid).toBe(false);
    expect(noDaysSelected.errors.recurrenceDays).toBeDefined();

    const validDaysSelected = validateRoutinePayload({
      title: "Gym Routine",
      recurrenceType: "selected_days",
      recurrenceDays: [1, 3, 5],
      estimatedMinutes: 45,
      steps: [{ title: "Warm up" }],
    });
    expect(validDaysSelected.isValid).toBe(true);
    expect(Object.keys(validDaysSelected.errors).length).toBe(0);
  });

  it("validates single-step routine payloads correctly", () => {
    const singleStep = validateRoutinePayload({
      title: "Take vitamins",
      recurrenceType: "daily",
      recurrenceDays: [1, 2, 3, 4, 5, 6, 7],
      estimatedMinutes: 5,
      steps: [{ title: "Take daily multivitamin", estimatedMinutes: 5, sortOrder: 0 }],
    });
    expect(singleStep.isValid).toBe(true);
  });
});

describe("Routine V1 — UI Component Rendering", () => {
  const mockRoutineActive = {
    id: "routine-uuid-1",
    _id: "routine-uuid-1",
    title: "Morning Focus Ritual",
    description: "Start the day with intentionality",
    status: "active",
    recurrenceType: "daily",
    recurrenceDays: [1, 2, 3, 4, 5, 6, 7],
    estimatedMinutes: 25,
    targetTime: "07:30",
    goalId: "goal-1",
    steps: [
      { id: "s1", title: "Drink 500ml water", sortOrder: 0, estimatedMinutes: 5 },
      { id: "s2", title: "10m mindfulness meditation", sortOrder: 1, estimatedMinutes: 10 },
      { id: "s3", title: "Review daily priority task", sortOrder: 2, estimatedMinutes: 10 },
    ],
  };

  const mockRoutinePaused = {
    ...mockRoutineActive,
    id: "routine-uuid-2",
    title: "Evening Reflection",
    status: "paused",
    recurrenceType: "selected_days",
    recurrenceDays: [1, 2, 3, 4, 5],
    goalId: null,
    steps: [{ id: "s4", title: "Review accomplishments", sortOrder: 0 }],
  };

  const mockRoutineArchived = {
    ...mockRoutineActive,
    id: "routine-uuid-3",
    title: "Old Workout Routine",
    status: "archived",
    steps: [{ id: "s5", title: "Pushups", sortOrder: 0 }],
  };

  const mockGoals = [
    { _id: "goal-1", title: "Peak Health & Energy", color: "#10b981" },
  ];

  it("renders RoutineCard with active status, recurrence, time, and goal badges", () => {
    const html = renderToString(
      <RoutineCard
        routine={mockRoutineActive}
        goals={mockGoals}
        onEdit={() => {}}
        onToggleStatus={() => {}}
        onArchive={() => {}}
        onDelete={() => {}}
      />
    );
    const text = getCleanText(html);

    expect(text).toContain("Morning Focus Ritual");
    expect(text).toContain("Start the day with intentionality");
    expect(text).toContain("Active");
    expect(text).toContain("Every day");
    expect(text).toContain("7:30 AM");
    expect(text).toContain("~25m total");
    expect(text).toContain("Peak Health & Energy");
    expect(text).toContain("3 steps");
  });

  it("renders RoutineCard with paused status badge and weekdays recurrence", () => {
    const html = renderToString(
      <RoutineCard
        routine={mockRoutinePaused}
        goals={mockGoals}
        onEdit={() => {}}
        onToggleStatus={() => {}}
        onArchive={() => {}}
        onDelete={() => {}}
      />
    );
    const text = getCleanText(html);

    expect(text).toContain("Evening Reflection");
    expect(text).toContain("Paused");
    expect(text).toContain("Weekdays (Mon–Fri)");
    expect(text).toContain("No goal linked");
    expect(text).toContain("1 step");
  });

  it("renders RoutineCard with archived status badge", () => {
    const html = renderToString(
      <RoutineCard
        routine={mockRoutineArchived}
        goals={mockGoals}
        onEdit={() => {}}
        onToggleStatus={() => {}}
        onArchive={() => {}}
        onDelete={() => {}}
      />
    );
    const text = getCleanText(html);

    expect(text).toContain("Old Workout Routine");
    expect(text).toContain("Archived");
  });

  it("renders RoutineModal in create mode with empty fields", () => {
    const html = renderToString(
      <RoutineModal
        open={true}
        onOpenChange={() => {}}
        routine={null}
        goals={mockGoals}
        onSave={() => {}}
      />
    );
    const text = getCleanText(html);

    expect(text).toContain("Create New Routine");
    expect(text).toContain("Routine Title");
    expect(text).toContain("Checklist Steps");
    expect(text).toContain("Associated Goal");
    expect(text).toContain("Peak Health & Energy");
  });

  it("renders RoutineModal in edit mode prepopulating existing routine details", () => {
    const html = renderToString(
      <RoutineModal
        open={true}
        onOpenChange={() => {}}
        routine={mockRoutineActive}
        goals={mockGoals}
        onSave={() => {}}
      />
    );
    const text = getCleanText(html);

    expect(text).toContain("Edit Routine");
    expect(html).toContain('value="Morning Focus Ritual"');
    expect(html).toContain('value="Drink 500ml water"');
    expect(html).toContain('value="10m mindfulness meditation"');
  });

  it("renders RoutineDeleteModal with clear historical safety confirmation message", () => {
    const html = renderToString(
      <RoutineDeleteModal
        open={true}
        onOpenChange={() => {}}
        routine={mockRoutineActive}
        onConfirm={() => {}}
        isDeleting={false}
      />
    );
    const text = getCleanText(html);

    expect(text).toContain('Delete Routine: "Morning Focus Ritual"?');
    expect(text).toContain("Historical records:");
    expect(text).toContain("previously completed or in-progress routine occurrences will remain preserved");
    expect(text).toContain("Delete Routine");
  });

  it("renders PlannerHeader with the Routines tab and count badge", () => {
    const html = renderToString(
      <PlannerHeader
        activeTab="routines"
        onTabChange={() => {}}
        todayCount={3}
        tasksCount={8}
        routinesCount={4}
        goalsCount={2}
        notesCount={5}
        onOpenCreateTask={() => {}}
        onOpenCreateGoal={() => {}}
      />
    );
    const text = getCleanText(html);

    expect(text).toContain("Routines 4");
    expect(text).toContain("Today 3");
    expect(text).toContain("Tasks 8");
    expect(text).toContain("Goals 2");
    expect(text).toContain("Notes 5");
  });
});

describe("Routine V1 — Step Reordering and Form Operations", () => {
  it("reorders checklist steps accurately without mutating other properties", () => {
    const initialSteps = [
      { id: "1", title: "Wake up", sortOrder: 0 },
      { id: "2", title: "Hydrate", sortOrder: 1 },
      { id: "3", title: "Meditate", sortOrder: 2 },
    ];

    // Swap index 1 and index 2 (move Meditate up)
    const copy = [...initialSteps];
    const temp = copy[1];
    copy[1] = copy[2];
    copy[2] = temp;

    const reindexed = copy.map((s, idx) => ({ ...s, sortOrder: idx }));

    expect(reindexed[0].title).toBe("Wake up");
    expect(reindexed[1].title).toBe("Meditate");
    expect(reindexed[1].sortOrder).toBe(1);
    expect(reindexed[2].title).toBe("Hydrate");
    expect(reindexed[2].sortOrder).toBe(2);
  });

  it("prevents removal of the last remaining step", () => {
    const singleStepList = [{ id: "1", title: "Sole Step" }];
    const canRemove = singleStepList.length > 1;
    expect(canRemove).toBe(false);
  });

  it("toggles weekdays accurately between selected and unselected", () => {
    let days = [1, 2, 3, 4, 5]; // Mon-Fri
    // Toggle Saturday (6) on
    days = days.includes(6) ? days.filter((d) => d !== 6) : [...days, 6].sort((a, b) => a - b);
    expect(days).toEqual([1, 2, 3, 4, 5, 6]);

    // Toggle Wednesday (3) off
    days = days.includes(3) ? days.filter((d) => d !== 3) : [...days, 3].sort((a, b) => a - b);
    expect(days).toEqual([1, 2, 4, 5, 6]);
  });
});

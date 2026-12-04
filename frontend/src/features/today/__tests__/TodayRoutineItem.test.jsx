import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import TodayRoutineItem from "../components/TodayRoutineItem.jsx";

describe("TodayRoutineItem", () => {
  const baseSingleStepOccurrence = {
    id: "occ-1",
    title: "Morning Review",
    targetTime: "08:30",
    status: "pending",
    totalSteps: 1,
    steps: [
      {
        id: "step-1",
        title: "Plan top 3 priorities",
        status: "pending",
        estimatedMinutes: 10,
      },
    ],
  };

  const baseMultiStepOccurrence = {
    id: "occ-2",
    title: "Evening Shutdown",
    targetTime: "18:00",
    status: "in_progress",
    totalSteps: 2,
    completedSteps: 1,
    steps: [
      {
        id: "step-a",
        title: "Close open loops",
        status: "completed",
        estimatedMinutes: 5,
      },
      {
        id: "step-b",
        title: "Prepare tomorrow",
        status: "pending",
        estimatedMinutes: 10,
      },
    ],
  };

  it("renders single-step routine inside Router without conditional hook errors", () => {
    const html = renderToString(
      <MemoryRouter>
        <TodayRoutineItem
          occurrence={baseSingleStepOccurrence}
          onCompleteStep={vi.fn()}
          onSkipOccurrence={vi.fn()}
          onUnskipOccurrence={vi.fn()}
          onStartFocusStep={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(html).toContain("Morning Review");
    expect(html).toContain("8:30 AM");
    expect(html).toContain('data-testid="focus-step-step-1"');
    expect(html).toContain("Focus");
  });

  it("renders expanded multi-step routine consistently across hook renders", () => {
    const html = renderToString(
      <MemoryRouter>
        <TodayRoutineItem
          occurrence={baseMultiStepOccurrence}
          initiallyExpanded={true}
          onCompleteStep={vi.fn()}
          onSkipOccurrence={vi.fn()}
          onUnskipOccurrence={vi.fn()}
          onStartFocusStep={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(html).toContain("Evening Shutdown");
    expect(html).toContain("Close open loops");
    expect(html).toContain("Prepare tomorrow");
  });
});

import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import { SessionReview } from "../components/review/SessionReview.jsx";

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

describe("SessionReview — Routine Step Focus Review UI", () => {
  it("renders routine-step review card when routineStepOccurrenceId is provided", () => {
    const html = renderToString(
      <SessionReview
        reviewData={{ mood: null, focus: null, distractions: "", taskOutcome: null, routineStepOutcome: null }}
        onUpdate={() => {}}
        onDistractionToggle={() => {}}
        onNewSession={() => {}}
        routineOccurrenceId="occ-123"
        routineStepOccurrenceId="step-occ-456"
        routineTitle="Morning Ritual"
        routineStepTitle="Cold Shower & Breathwork"
      />
    );

    expect(html).toContain('data-testid="routine-step-review"');
    const text = getCleanText(html);
    expect(text).toContain("Routine Step");
    expect(text).toContain("Morning Ritual");
    expect(text).toContain("How did this routine step go?");
    expect(text).toContain("Cold Shower & Breathwork");
    expect(text).toContain("Completed");
    expect(text).toContain("Partially Completed");
    expect(text).toContain("Not Completed");
  });

  it("does not render routine-step review card for quick sessions without routine associations", () => {
    const html = renderToString(
      <SessionReview
        reviewData={{ mood: null, focus: null, distractions: "", taskOutcome: null }}
        onUpdate={() => {}}
        onDistractionToggle={() => {}}
        onNewSession={() => {}}
        taskTitle="Quick Focus"
        linkedTasks={[]}
      />
    );

    expect(html).not.toContain('data-testid="routine-step-review"');
    const text = getCleanText(html);
    expect(text).not.toContain("Routine Step");
    expect(text).not.toContain("How did this routine step go?");
  });

  it("preserves standard single task outcome review when session is linked to a task", () => {
    const html = renderToString(
      <SessionReview
        reviewData={{ mood: null, focus: null, distractions: "", taskOutcome: null }}
        onUpdate={() => {}}
        onDistractionToggle={() => {}}
        onNewSession={() => {}}
        taskTitle="Write Technical Architecture Doc"
        linkedTasks={[{ id: "task-1", title: "Write Technical Architecture Doc" }]}
        isSingleTask={true}
      />
    );

    expect(html).not.toContain('data-testid="routine-step-review"');
    const text = getCleanText(html);
    expect(text).toContain("How did this task go?");
    expect(text).toContain("Write Technical Architecture Doc");
  });

  it("preserves multi-task outcome list when multiple tasks are linked", () => {
    const html = renderToString(
      <SessionReview
        reviewData={{ mood: null, focus: null, distractions: "", taskOutcomes: {} }}
        onUpdate={() => {}}
        onDistractionToggle={() => {}}
        onNewSession={() => {}}
        linkedTasks={[
          { id: "task-1", title: "Task One" },
          { id: "task-2", title: "Task Two" },
        ]}
      />
    );

    expect(html).not.toContain('data-testid="routine-step-review"');
    const text = getCleanText(html);
    expect(text).toContain("Task Outcomes");
    expect(text).toContain("Task One");
    expect(text).toContain("Task Two");
  });

  it("displays the selected routine outcome badge when routineStepOutcome is set in reviewData", () => {
    const html = renderToString(
      <SessionReview
        reviewData={{
          mood: 4,
          focus: 4,
          distractions: "",
          routineStepOutcome: "completed",
          taskOutcome: "completed",
        }}
        onUpdate={() => {}}
        onDistractionToggle={() => {}}
        onNewSession={() => {}}
        routineOccurrenceId="occ-123"
        routineStepOccurrenceId="step-occ-456"
        routineTitle="Morning Ritual"
        routineStepTitle="Cold Shower & Breathwork"
      />
    );

    expect(html).toContain('data-testid="routine-step-review"');
    const text = getCleanText(html);
    expect(text).toContain("completed");
    expect(text).toContain("Reflections complete. Ready to save!");
  });

  it("does not render routine-step review card if only routineOccurrenceId is set without routineStepOccurrenceId", () => {
    const html = renderToString(
      <SessionReview
        reviewData={{ mood: null, focus: null, distractions: "", taskOutcome: null }}
        onUpdate={() => {}}
        onDistractionToggle={() => {}}
        onNewSession={() => {}}
        routineOccurrenceId="occ-123"
        routineStepOccurrenceId={null}
        routineTitle="Routine Level Session"
      />
    );

    expect(html).not.toContain('data-testid="routine-step-review"');
    const text = getCleanText(html);
    expect(text).not.toContain("How did this routine step go?");
  });
});

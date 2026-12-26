import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("../../../../services/scheduleService.js", () => ({
  default: { getBlocksByTask: vi.fn().mockResolvedValue([]) },
}));

vi.mock("../../../../services/taskService.js", () => ({
  default: { getTaskFriction: vi.fn().mockResolvedValue(null) },
}));

const { default: TasksView } = await import("../components/TasksView.jsx");
const { default: TodayPlanView } = await import("../components/TodayPlanView.jsx");
const { getTodayProductDate } = await import("@/utils/dateUtils.js");

describe("Completed & Cancelled Task Schedule Lock", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("hides Add to Today / Move to Today / Remove buttons in TasksView inspector for completed tasks, while showing them for todo tasks", () => {
    const today = getTodayProductDate();

    const completedUnscheduled = {
      _id: "t-done-unscheduled",
      title: "Finished Unscheduled",
      status: "completed",
      priority: "medium",
      plannedDate: null,
      customPlannedDate: null,
    };

    const completedToday = {
      _id: "t-done-today",
      title: "Finished Today",
      status: "completed",
      priority: "medium",
      plannedDate: today,
      customPlannedDate: today,
    };

    const activeUnscheduled = {
      _id: "t-active-unscheduled",
      title: "Active Unscheduled",
      status: "todo",
      priority: "medium",
      plannedDate: null,
      customPlannedDate: null,
    };

    const htmlDoneUnscheduled = renderToStaticMarkup(
      React.createElement(TasksView, {
        tasks: [completedUnscheduled],
        selectedTaskId: completedUnscheduled._id,
        onSelectTask: vi.fn(),
        onToggleStatus: vi.fn(),
        onStartFocus: vi.fn(),
        onAddToToday: vi.fn(),
        onRemoveFromToday: vi.fn(),
        onEditTask: vi.fn(),
        onDeleteTask: vi.fn(),
        onOpenCreateTask: vi.fn(),
      })
    );

    expect(htmlDoneUnscheduled).toContain("Unscheduled");
    expect(htmlDoneUnscheduled).not.toContain("+ Add to Today");
    expect(htmlDoneUnscheduled).not.toContain("Move to Today");
    expect(htmlDoneUnscheduled).not.toContain("+ Today");

    const htmlDoneToday = renderToStaticMarkup(
      React.createElement(TasksView, {
        tasks: [completedToday],
        selectedTaskId: completedToday._id,
        onSelectTask: vi.fn(),
        onToggleStatus: vi.fn(),
        onStartFocus: vi.fn(),
        onAddToToday: vi.fn(),
        onRemoveFromToday: vi.fn(),
        onEditTask: vi.fn(),
        onDeleteTask: vi.fn(),
        onOpenCreateTask: vi.fn(),
      })
    );

    expect(htmlDoneToday).toContain("Scheduled");
    expect(htmlDoneToday).not.toContain(">Remove<");

    const htmlActive = renderToStaticMarkup(
      React.createElement(TasksView, {
        tasks: [activeUnscheduled],
        selectedTaskId: activeUnscheduled._id,
        onSelectTask: vi.fn(),
        onToggleStatus: vi.fn(),
        onStartFocus: vi.fn(),
        onAddToToday: vi.fn(),
        onRemoveFromToday: vi.fn(),
        onEditTask: vi.fn(),
        onDeleteTask: vi.fn(),
        onOpenCreateTask: vi.fn(),
      })
    );

    expect(htmlActive).toContain("+ Add to Today");
  });

  it("hides Remove from Today action for completed tasks in TodayPlanView", () => {
    const today = getTodayProductDate();
    const html = renderToStaticMarkup(
      React.createElement(TodayPlanView, {
        tasks: [
          {
            _id: "t-done",
            title: "Completed Today Item",
            status: "completed",
            priority: "medium",
            plannedDate: today,
            customPlannedDate: today,
          },
          {
            _id: "t-open",
            title: "Open Today Item",
            status: "todo",
            priority: "medium",
            plannedDate: today,
            customPlannedDate: today,
          },
        ],
        onToggleStatus: vi.fn(),
        onStartFocus: vi.fn(),
        onAddToToday: vi.fn(),
        onRemoveFromToday: vi.fn(),
        onEditTask: vi.fn(),
        onDeleteTask: vi.fn(),
        onOpenCreateTask: vi.fn(),
      })
    );

    // Only one Remove button should appear (for Open Today Item, not Completed Today Item)
    const removeMatches = html.match(/Remove from Today&#x27;s Plan/g) || [];
    expect(removeMatches).toHaveLength(1);
  });
});

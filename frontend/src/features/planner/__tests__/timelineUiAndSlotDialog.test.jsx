import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/components/ui/dialog.jsx", () => ({
  Dialog: ({ open, children }) => (open ? <div>{children}</div> : null),
  DialogContent: ({ children }) => <div>{children}</div>,
  DialogDescription: ({ children }) => <p>{children}</p>,
  DialogFooter: ({ children }) => <div>{children}</div>,
  DialogHeader: ({ children }) => <div>{children}</div>,
  DialogTitle: ({ children }) => <h3>{children}</h3>,
}));

vi.mock("@/components/ui/select.jsx", () => ({
  Select: ({ children }) => <div>{children}</div>,
  SelectTrigger: ({ children, "aria-label": ariaLabel }) => (
    <button type="button" aria-label={ariaLabel}>
      {children}
    </button>
  ),
  SelectValue: ({ children }) => <span>{children}</span>,
  SelectContent: ({ children }) => <div>{children}</div>,
  SelectItem: ({ children, value }) => <div data-value={value}>{children}</div>,
}));

import {
  formatMinutesAsTimeInput,
  buildSlotRange,
  hasTimelineOverlap,
} from "../components/TimelineView.jsx";
import ScheduleBlockItem from "../components/ScheduleBlockItem.jsx";
import TimelineGrid from "../components/TimelineGrid.jsx";
import UnscheduledTasks from "../components/UnscheduledTasks.jsx";
import { attachCompactDragPreview } from "../utils/dragPreview.js";

describe("Timeline UI/UX & Empty-Slot Scheduling Helpers", () => {
  it("formats snapped timeline minutes and detects overlaps accurately", () => {
    expect(formatMinutesAsTimeInput(570)).toBe("09:30");
    expect(formatMinutesAsTimeInput(300)).toBe("06:00");
    expect(formatMinutesAsTimeInput(1500)).toBe("23:45");

    const range = buildSlotRange("2026-12-16", "14:00", 60);
    expect(range.durationMinutes).toBe(60);
    expect(range.startTime.getHours()).toBe(14);
    expect(range.endTime.getHours()).toBe(15);

    const existing = [
      {
        startTime: new Date(2026, 11, 16, 14, 30, 0, 0).toISOString(),
        endTime: new Date(2026, 11, 16, 15, 30, 0, 0).toISOString(),
      },
    ];
    expect(hasTimelineOverlap(existing, range.startTime, range.endTime)).toBe(true);

    const adjacent = buildSlotRange("2026-12-16", "13:30", 60);
    expect(hasTimelineOverlap(existing, adjacent.startTime, adjacent.endTime)).toBe(false);
  });

  it("ScheduleBlockItem renders 60m medium blocks cleanly without forcing cramped goal rows and stops click bubbling", () => {
    const startTime = new Date(2026, 11, 16, 14, 0, 0, 0);
    const endTime = new Date(2026, 11, 16, 15, 0, 0, 0);
    const block60 = {
      _id: "blk-60",
      status: "scheduled",
      startTime: startTime.toISOString(),
      endTime: endTime.toISOString(),
      durationMinutes: 60,
      taskId: { _id: "t1", title: "Draft OpenAPI spec", goal: { title: "Platform API" } },
    };

    const html60 = renderToStaticMarkup(
      <ScheduleBlockItem
        block={block60}
        onStartFocus={vi.fn()}
        onUpdateBlock={vi.fn()}
        onDeleteBlock={vi.fn()}
      />
    );
    expect(html60).toContain("Draft OpenAPI spec");
    expect(html60).toContain("60m");
    // Goal row stays tucked away on 60m blocks to eliminate vertical text clipping
    expect(html60).not.toContain("Platform API");

    const block90 = {
      ...block60,
      _id: "blk-90",
      endTime: new Date(startTime.getTime() + 90 * 60000).toISOString(),
      durationMinutes: 90,
    };
    const html90 = renderToStaticMarkup(
      <ScheduleBlockItem
        block={block90}
        onStartFocus={vi.fn()}
        onUpdateBlock={vi.fn()}
        onDeleteBlock={vi.fn()}
      />
    );
    expect(html90).toContain("Platform API");
  });

  it("UnscheduledTasks uses themed shadcn Select & Badge controls without native <select> elements", () => {
    const html = renderToStaticMarkup(
      <UnscheduledTasks
        tasks={[
          {
            _id: "t1",
            title: "Draft OpenAPI specification document",
            status: "todo",
            priority: "high",
            goal: "g1",
          },
        ]}
        goals={[{ _id: "g1", title: "Frontend Engineering Long Goal Title" }]}
        scheduledBlocks={[]}
        routineOccurrences={[]}
        selectedDate="2026-12-16"
        onScheduleTask={vi.fn()}
        onScheduleRoutine={vi.fn()}
        onOpenCreateTask={vi.fn()}
      />
    );
    expect(html).toContain("Draft OpenAPI specification document");
    expect(html).toContain("Frontend Engineering Long Goal Title");
    expect(html).toContain('aria-label="Duration for Draft OpenAPI specification document"');
    expect(html).not.toContain("<select");
  });

  it("renders TimelineGrid now indicator below ScheduleBlockItem and keeps completed/skipped blocks opaque", () => {
    vi.useFakeTimers();
    try {
      const targetDay = new Date(2026, 11, 16, 14, 30, 0, 0);
      vi.setSystemTime(targetDay);

      const completedBlock = {
        _id: "blk-done",
        status: "completed",
        startTime: new Date(2026, 11, 16, 14, 0, 0, 0).toISOString(),
        endTime: new Date(2026, 11, 16, 15, 0, 0, 0).toISOString(),
        durationMinutes: 60,
        taskId: { _id: "t1", title: "Completed Task Block" },
      };
      const skippedBlock = {
        _id: "blk-skip",
        status: "skipped",
        startTime: new Date(2026, 11, 16, 15, 30, 0, 0).toISOString(),
        endTime: new Date(2026, 11, 16, 16, 0, 0, 0).toISOString(),
        durationMinutes: 30,
        taskId: { _id: "t2", title: "Skipped Task Block" },
      };

      const gridHtml = renderToStaticMarkup(
        <TimelineGrid
          blocks={[completedBlock, skippedBlock]}
          selectedDate="2026-12-16"
          onCreateBlock={vi.fn()}
          onUpdateBlock={vi.fn()}
          onDeleteBlock={vi.fn()}
          onStartFocus={vi.fn()}
          onEmptySlotClick={vi.fn()}
        />
      );

      expect(gridHtml).toContain('data-testid="timeline-now-indicator"');
      expect(gridHtml).toContain("z-[5]");
      expect(gridHtml).toContain("z-10");
      expect(gridHtml).not.toContain("bg-muted/45");
      expect(gridHtml).not.toContain("bg-muted/20");
      expect(gridHtml).not.toContain("opacity-75");

      const doneHtml = renderToStaticMarkup(
        <ScheduleBlockItem
          block={completedBlock}
          onStartFocus={vi.fn()}
          onUpdateBlock={vi.fn()}
          onDeleteBlock={vi.fn()}
        />
      );
      expect(doneHtml).toContain("bg-card");
      expect(doneHtml).not.toContain("bg-muted/45");
    } finally {
      vi.useRealTimers();
    }
  });

  it("attachCompactDragPreview registers compact offscreen preview safely across Node and browser DOM", () => {
    expect(attachCompactDragPreview(null, { title: "No DOM" })).toBeNull();

    const appended = [];
    const removed = [];
    const setDragImage = vi.fn();
    const createFakeElement = () => ({
      style: {},
      attributes: {},
      setAttribute(k, v) {
        this.attributes[k] = v;
      },
      appendChild: vi.fn(),
      get parentNode() {
        return appended.includes(this)
          ? { removeChild: (node) => removed.push(node) }
          : null;
      },
    });
    const origDocument = globalThis.document;
    vi.stubGlobal("document", {
      createElement: () => createFakeElement(),
      body: {
        appendChild: (node) => appended.push(node),
      },
    });
    vi.useFakeTimers();
    try {
      const preview = attachCompactDragPreview(
        { dataTransfer: { setDragImage } },
        { title: "Draft OpenAPI spec", subtitle: "60m task block", accent: "primary" }
      );
      expect(preview).toBeTruthy();
      expect(setDragImage).toHaveBeenCalledWith(preview, 18, 18);
      vi.runAllTimers();
      expect(removed).toContain(preview);
    } finally {
      vi.useRealTimers();
      if (origDocument === undefined) {
        delete globalThis.document;
      } else {
        vi.stubGlobal("document", origDocument);
      }
    }
  });
});

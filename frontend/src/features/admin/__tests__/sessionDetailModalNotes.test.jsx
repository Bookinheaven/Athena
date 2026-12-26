import { describe, it, expect, vi } from "vitest";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("@/components/ui/dialog", () => ({
  Dialog: ({ open, children }) => (open ? <div>{children}</div> : null),
  DialogContent: ({ children }) => <div>{children}</div>,
}));

import {
  SessionDetailModal,
  normalizeSessionNotes,
  normalizeAdminSession,
} from "../components/SessionDetailModal.jsx";

describe("Batch 1.3 — Admin SessionDetailModal & UserDetailModal note normalization", () => {
  const baseSession = {
    id: "sess-1",
    userName: "Morgan Lee",
    title: "System Design Sprint",
    status: "completed",
    totalDuration: 3600,
    breaksNumber: 2,
    focus: 5,
    mood: "happy",
    distractions: "None",
    timestamp: "2026-12-16T10:30:00Z",
    todos: [{ text: "Draft schema", completed: true }],
  };

  it("1. renders plain string and JSON-stringified session.notes safely without crashing", () => {
    const plainHtml = renderToStaticMarkup(
      <SessionDetailModal
        open={true}
        onClose={vi.fn()}
        session={{ ...baseSession, notes: "Focused deeply on retry logic." }}
      />
    );
    expect(plainHtml).toContain("Notes");
    expect(plainHtml).toContain("Focused deeply on retry logic.");

    const jsonHtml = renderToStaticMarkup(
      <SessionDetailModal
        open={true}
        onClose={vi.fn()}
        session={{
          ...baseSession,
          notes: JSON.stringify([{ title: "API Note", content: "Cache invalidated cleanly" }]),
        }}
      />
    );
    expect(jsonHtml).toContain("API Note");
    expect(jsonHtml).toContain("Cache invalidated cleanly");
  });

  it("2. renders array notes (strings and objects) correctly", () => {
    const html = renderToStaticMarkup(
      <SessionDetailModal
        open={true}
        onClose={vi.fn()}
        session={{
          ...baseSession,
          notes: [
            "Quick plain bullet",
            { title: "Decision", content: "Use pointer events" },
            { text: "Verify rollback" },
          ],
        }}
      />
    );
    expect(html).toContain("Quick plain bullet");
    expect(html).toContain("Decision");
    expect(html).toContain("Use pointer events");
    expect(html).toContain("Verify rollback");
  });

  it("3. handles empty and missing notes safely without rendering empty Notes panel", () => {
    for (const emptyShape of ["", "   ", "[]", [], null, undefined]) {
      const html = renderToStaticMarkup(
        <SessionDetailModal
          open={true}
          onClose={vi.fn()}
          session={{ ...baseSession, notes: emptyShape }}
        />
      );
      expect(html).not.toContain(">Notes<");
      expect(html).toContain("System Design Sprint");
    }
  });

  it("4. handles unexpected note shapes without crashing React rendering", () => {
    expect(normalizeSessionNotes(false)).toEqual([]);
    expect(normalizeSessionNotes(NaN)).toEqual([]);
    expect(normalizeSessionNotes({ unrelated: { nested: true } })).toEqual([]);
    expect(normalizeSessionNotes([null, undefined, false, { bad: {} }, 42])).toEqual([
      { text: "42" },
    ]);

    const html = renderToStaticMarkup(
      <SessionDetailModal
        open={true}
        onClose={vi.fn()}
        session={{
          ...baseSession,
          notes: { content: "Single object note", extra: { nested: 1 } },
          todos: "not-valid-json",
        }}
      />
    );
    expect(html).toContain("Single object note");
  });

  it("5. preserves existing session details and normalizes UserDetailModal session shapes compatibly", () => {
    const rawUserDetailSession = {
      id: "sess-raw",
      title: "Architecture Deep Work",
      status: "completed",
      durationMinutes: 45,
      startedAt: "2026-12-16T08:00:00Z",
      feedback: {
        focusRating: 4,
        moodRating: "happy",
        distractionsNotes: "Slack ping",
      },
      todos: JSON.stringify([{ text: "Review PR", completed: false }]),
      notes: "Single string note from raw user data",
    };

    const normalized = normalizeAdminSession(rawUserDetailSession, {
      fullName: "Jordan Taylor",
      username: "jtaylor",
    });

    const html = renderToStaticMarkup(
      <SessionDetailModal open={true} onClose={vi.fn()} session={normalized} />
    );

    expect(html).toContain("Jordan Taylor");
    expect(html).toContain("Architecture Deep Work");
    expect(html).toContain("45m");
    expect(html).toContain("focus/5");
    expect(html).toContain("Review PR");
    expect(html).toContain("Slack ping");
    expect(html).toContain("Single string note from raw user data");
  });
});

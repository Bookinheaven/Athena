import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToString } from "react-dom/server";
import {
  MAX_ASK_QUESTION_LENGTH,
  validateQuestion,
  validateAskAthenaResponse,
  formatGroundedFactValue,
  formatTimeWindow,
  mapAiError,
} from "../utils/askAthenaHelpers.js";
import { AskAthenaResponseCard } from "../components/AskAthenaResponseCard.jsx";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const AI_DIR = path.resolve(__dirname, "..");
const SETTINGS_DIR = path.resolve(__dirname, "../../settings/components");

describe("Ask Athena Helpers — Validation, Grounding & Errors", () => {
  it("validates question length and emptiness cleanly", () => {
    expect(validateQuestion("")).toMatchObject({ ok: false });
    expect(validateQuestion("   \n  ")).toMatchObject({ ok: false });
    expect(validateQuestion(null)).toMatchObject({ ok: false });
    expect(validateQuestion("a".repeat(MAX_ASK_QUESTION_LENGTH + 1))).toMatchObject({
      ok: false,
    });
    expect(validateQuestion("  What should I focus on today?  ")).toEqual({
      ok: true,
      value: "What should I focus on today?",
      error: "",
    });
  });

  it("ignores free-form answer.facts and validates structured answer.groundedFacts only", () => {
    const valid = validateAskAthenaResponse({
      success: true,
      answer: {
        summary: "Focus on your priority task.",
        facts: ["FAKE UNVERIFIED 999 TASKS"],
        groundedFacts: [
          {
            id: "today.planned_tasks",
            source: "today_overview",
            label: "Planned tasks today",
            value: 2,
            statement: "Planned tasks today: 2.",
            timeWindow: { type: "product_date", date: "2026-12-25", timezone: "Asia/Kolkata" },
          },
        ],
        suggestions: [
          {
            title: "Start a 25m focus session",
            rationale: "Builds momentum quickly.",
            priority: "high",
          },
        ],
        confidence: "medium",
        warnings: ["Some records were truncated."],
      },
      meta: {
        timezone: "Asia/Kolkata",
        productDate: "2026-12-25",
        truncated: true,
        grounding: {
          factsOrigin: "backend_context",
          modelSummaryVerified: false,
          ignoredRefCount: 1,
          unavailableRefCount: 0,
        },
      },
    });

    expect(valid.ok).toBe(true);
    expect(valid.data.groundedFacts).toHaveLength(1);
    expect(valid.data.groundedFacts[0].value).toBe(2);
    expect(valid.data.meta.modelSummaryVerified).toBe(false);
    expect(valid.data.meta.truncated).toBe(true);
    expect(valid.data.meta.ignoredRefCount).toBe(1);
    expect(JSON.stringify(valid.data)).not.toContain("FAKE UNVERIFIED 999 TASKS");
  });

  it("rejects malformed API responses strictly", () => {
    expect(validateAskAthenaResponse(null)).toMatchObject({ ok: false, reason: "invalid_envelope" });
    expect(validateAskAthenaResponse({ success: false, answer: {} })).toMatchObject({
      ok: false,
      reason: "invalid_envelope",
    });
    expect(validateAskAthenaResponse({ success: true, answer: { summary: "" } })).toMatchObject({
      ok: false,
      reason: "missing_summary",
    });
    expect(
      validateAskAthenaResponse({
        success: true,
        answer: {
          summary: "Hi",
          groundedFacts: [{ id: "only-id" }],
        },
      })
    ).toMatchObject({ ok: false, reason: "invalid_grounded_fact" });
    expect(
      validateAskAthenaResponse({
        success: true,
        answer: {
          summary: "Hi",
          suggestions: [{ title: "Missing rationale" }],
        },
      })
    ).toMatchObject({ ok: false, reason: "invalid_suggestion" });
  });

  it("formats durations, counts, and time windows cleanly", () => {
    expect(formatGroundedFactValue({ id: "focus.actual_focus_seconds", value: 1500 })).toBe(
      "25m"
    );
    expect(formatGroundedFactValue({ id: "today.current_streak", value: 1 })).toBe("1 day");
    expect(formatGroundedFactValue({ id: "today.focus_minutes", value: null })).toBe(
      "Unavailable"
    );
    expect(
      formatTimeWindow({
        type: "date_range",
        startDate: "2026-12-19",
        endDate: "2026-12-25",
        timezone: "Asia/Kolkata",
      })
    ).toBe("2026-12-19 – 2026-12-25 (Asia/Kolkata)");
  });

  it("maps every AI error condition into safe human-readable messages", () => {
    expect(mapAiError({ code: "AI_DISABLED", status: 503 }).title).toMatch(/unavailable/i);
    expect(mapAiError({ code: "AI_CONSENT_REQUIRED", status: 403 }).action).toBe(
      "open_settings"
    );
    expect(
      mapAiError({ code: "AI_RATE_LIMITED", status: 429, message: "Too many AI requests" }).code
    ).toBe("AI_RATE_LIMITED");
    expect(
      mapAiError({
        code: "AI_RATE_LIMITED",
        status: 429,
        message: "Too many concurrent AI requests",
      }).code
    ).toBe("AI_CONCURRENT_LIMIT");
    expect(mapAiError({ code: "AI_PROVIDER_UNAVAILABLE", status: 503 }).title).toMatch(
      /temporarily unavailable/i
    );
    expect(mapAiError({ code: "AI_PROVIDER_TIMEOUT", status: 504 }).retryable).toBe(true);
    expect(mapAiError({ code: "AI_MALFORMED_OUTPUT", status: 502 }).code).toBe(
      "AI_MALFORMED_OUTPUT"
    );
    expect(mapAiError({ name: "AbortError" }).cancelled).toBe(true);
    expect(mapAiError({ isNetworkError: true }).code).toBe("NETWORK_ERROR");
    expect(mapAiError({ status: 401 }).code).toBe("UNAUTHORIZED");
    expect(
      mapAiError({
        code: "AI_INVALID_REQUEST",
        status: 400,
        message: "question must not be empty.",
      }).title
    ).toBe("Check your question");
    expect(
      mapAiError({
        code: "AI_INVALID_REQUEST",
        status: 400,
        message: "Invalid AI request (messages.2.content: Too big).",
      }).title
    ).toBe("Unable to prepare request");
    expect(
      JSON.stringify(
        mapAiError({ status: 500, message: "stack trace secret postgres password" })
      )
    ).not.toContain("secret");
  });
});

describe("AskAthenaResponseCard — Grounded Presentation & Theme Hygiene", () => {
  it("separates Your Athena activity, AI interpretation, Recommendations with grounded tasks, and warnings clearly", () => {
    const html = renderToString(
      React.createElement(AskAthenaResponseCard, {
        response: {
          activitySummary: {
            origin: "backend_deterministic",
            productDate: "2026-12-25",
            timezone: "Asia/Kolkata",
            truncated: true,
            today: {
              headline: "Today (2026-12-25, Asia/Kolkata): 2 planned (1 completed, 1 unfinished today).",
            },
            focus: {
              headline: "Focus activity (2026-12-19 to 2026-12-25, Asia/Kolkata): 2 sessions (1 completed, 1 abandoned), 40m actual focus, 3m actual break.",
              sessionsCompleted: 1,
              sessionsAbandoned: 1,
              sessionsOtherOutcome: 0,
              actualFocusFormatted: "40m",
              actualBreakFormatted: "3m",
            },
            missingMetrics: ["Average mood"],
          },
          summary: "You are close to finishing today's plan.",
          groundedFacts: [
            {
              id: "today.planned_tasks",
              source: "today_overview",
              label: "Planned tasks today",
              value: 2,
              timeWindow: {
                type: "product_date",
                date: "2026-12-25",
                timezone: "Asia/Kolkata",
              },
              truncated: true,
            },
          ],
          suggestions: [
            {
              title: "Block 30 minutes",
              rationale: "Protect time for the top priority task.",
              priority: "high",
              groundedTasks: [
                {
                  id: "task:uuid-1",
                  title: "Prepare quarterly roadmap",
                  status: "todo",
                  priority: "high",
                  estimatedMinutes: 45,
                  dueDate: null,
                  plannedDate: "2026-12-25",
                  isPlannedToday: true,
                  isOverdue: null,
                },
              ],
            },
          ],
          warnings: ["Some Athena records were truncated to fit context limits."],
          meta: {
            productDate: "2026-12-25",
            timezone: "Asia/Kolkata",
            truncated: true,
          },
        },
      })
    );

    expect(html).toContain("Context incomplete");
    expect(html).toContain("Your Athena activity");
    expect(html).toContain("Verified data");
    expect(html).toContain("40m actual focus");
    expect(html).toContain("1 abandoned");
    expect(html).toContain("Unavailable: Average mood.");
    expect(html).toContain("AI interpretation");
    expect(html).toContain("AI-generated · not verified");
    expect(html).toContain("Planned tasks today");
    expect(html).toContain("Today overview");
    expect(html).toContain("2026-12-25 (Asia/Kolkata)");
    expect(html).toContain("Partial");
    expect(html).toContain("Recommendations");
    expect(html).toContain("Suggestions only");
    expect(html).toContain("Block 30 minutes");
    expect(html).toContain("Prepare quarterly roadmap");
    expect(html).toContain("planned 2026-12-25");
    expect(html).not.toContain("today.planned_tasks");
    expect(html).not.toContain("task:uuid-1");
  });

  it("handles empty grounded facts gracefully", () => {
    const html = renderToString(
      React.createElement(AskAthenaResponseCard, {
        response: {
          summary: "Here is general guidance.",
          groundedFacts: [],
          suggestions: [],
          warnings: [],
          meta: { truncated: false },
        },
      })
    );
    expect(html).toContain("No specific Athena data records were cited");
    expect(html).not.toContain("Context incomplete");
  });

  it("keeps authoritative unfinished tasks, 7-day focus window, and null metrics dominant over misleading model prose", () => {
    const html = renderToString(
      React.createElement(AskAthenaResponseCard, {
        response: {
          activitySummary: {
            origin: "backend_deterministic",
            productDate: "2026-12-26",
            timezone: "Asia/Kolkata",
            truncated: true,
            today: {
              headline:
                "Today (2026-12-26, Asia/Kolkata): 2 planned (1 completed, 1 unfinished today), 1 overdue, 3 total unfinished.",
              focusMinutesToday: null,
            },
            focus: {
              headline:
                "Focus activity (2026-12-20 to 2026-12-26, Asia/Kolkata): 2 sessions (1 completed, 1 abandoned), 40m actual focus, 3m actual break.",
              sessionsCompleted: 1,
              sessionsAbandoned: 1,
              sessionsOtherOutcome: 0,
              actualFocusFormatted: "40m",
              actualBreakFormatted: "3m",
            },
            tasks: {
              totalMatching: 3,
              returnedCount: 2,
              truncated: true,
              unfinishedTodayCount: 1,
              items: [
                {
                  id: "task:roadmap-1",
                  title: "Prepare quarterly roadmap",
                  status: "todo",
                  priority: "high",
                  dueDate: null,
                  plannedDate: "2026-12-26",
                  isPlannedToday: true,
                  isOverdue: null,
                },
                {
                  id: "task:expense-2",
                  title: "Submit expense report",
                  status: "todo",
                  priority: "medium",
                  dueDate: "2026-12-24",
                  plannedDate: null,
                  isPlannedToday: false,
                  isOverdue: true,
                },
              ],
            },
            missingMetrics: ["Today's focus minutes"],
          },
          summary:
            "Prepare quarterly roadmap is overdue, focus minutes were 0, and today you spent 2400s focused.",
          groundedFacts: [],
          suggestions: [],
          warnings: [],
          meta: { productDate: "2026-12-26", timezone: "Asia/Kolkata", truncated: true },
        },
      })
    );

    expect(html).toContain("Unfinished tasks (3 total · 1 today)");
    expect(html).toContain("Showing 2 of 3");
    expect(html).toContain("Unfinished today");
    expect(html).toContain("Other unfinished tasks");
    // Regression: task rows stack metadata beneath the title so long titles stay readable on narrow sheets/mobile
    expect(html).toContain("flex-col gap-0.5");
    expect(html).toContain("break-words");
    expect(html).toContain("2026-12-20 to 2026-12-26");
    expect(html).toContain("Unavailable: Today&#x27;s focus minutes.");
    expect(html).toContain("AI-generated · not verified");
    expect(html).not.toContain("task:roadmap-1");
    expect(html).not.toContain("task:expense-2");
  });

  it("uses semantic theme tokens with no hardcoded hex colors and guards motion safely", () => {
    const allFiles = [
      path.join(AI_DIR, "components/AskAthenaSheet.jsx"),
      path.join(AI_DIR, "components/AskAthenaResponseCard.jsx"),
      path.join(SETTINGS_DIR, "AiSettings.jsx"),
    ];

    for (const file of allFiles) {
      const content = fs.readFileSync(file, "utf8");
      expect(content).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    }

    for (const file of [
      path.join(AI_DIR, "components/AskAthenaSheet.jsx"),
      path.join(SETTINGS_DIR, "AiSettings.jsx"),
    ]) {
      const content = fs.readFileSync(file, "utf8");
      expect(content).toMatch(/motion-safe:|motion-reduce:/);
    }

    const responseCardContent = fs.readFileSync(
      path.join(AI_DIR, "components/AskAthenaResponseCard.jsx"),
      "utf8"
    );
    expect(responseCardContent).not.toMatch(/\banimate-|\btransition-/);
  });
});

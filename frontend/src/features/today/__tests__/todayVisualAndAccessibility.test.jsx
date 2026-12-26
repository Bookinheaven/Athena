import { describe, it, expect, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";

vi.mock("@/components/ui/dialog.jsx", () => ({
  Dialog: ({ open, children }) => (open ? <div data-testid="mock-dialog">{children}</div> : null),
  DialogContent: ({ children }) => <div>{children}</div>,
  DialogHeader: ({ children }) => <div>{children}</div>,
  DialogTitle: ({ children }) => <h2>{children}</h2>,
  DialogDescription: ({ children }) => <p>{children}</p>,
}));

import DailyProgress from "../components/DailyProgress.jsx";
import StreakSummary from "../components/StreakSummary.jsx";
import NextAction from "../components/NextAction.jsx";
import TodayRoutines from "../components/TodayRoutines.jsx";
import TodayRoutineItem from "../components/TodayRoutineItem.jsx";
import TodayTaskItem from "../components/TodayTaskItem.jsx";
import DailyCloseoutModal from "../components/DailyCloseoutModal.jsx";
import { AVAILABLE_THEMES, parseCssThemeTokens } from "../../../styles/themes/catalog.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_SRC = path.resolve(__dirname, "../../..");

const P1A_FILES = [
  "pages/user/dashboard/UserDashboard.jsx",
  "features/today/components/DailyProgress.jsx",
  "features/today/components/StreakSummary.jsx",
  "features/today/components/NextAction.jsx",
  "features/today/components/TodayRoutines.jsx",
  "features/today/components/TodayRoutineItem.jsx",
  "features/today/components/TodayTaskItem.jsx",
  "features/today/components/DailyCloseoutModal.jsx",
];

describe("Page 01 Today Dashboard — P1-A Visual Foundation & Interaction Refinement", () => {
  it("replaces all hardcoded semantic palette classes and gradients across P1-A files", () => {
    const forbiddenPaletteRegex =
      /\b(emerald|amber|red|blue|green|orange|purple|pink)-\d{2,3}\b|\btext-white\b|\bbg-gradient-/;

    for (const relPath of P1A_FILES) {
      const source = fs.readFileSync(path.join(FRONTEND_SRC, relPath), "utf8");
      expect(source, `${relPath} should not contain hardcoded palette classes or gradients`).not.toMatch(
        forbiddenPaletteRegex
      );
    }

    const userDashboardSource = fs.readFileSync(
      path.join(FRONTEND_SRC, "pages/user/dashboard/UserDashboard.jsx"),
      "utf8"
    );
    expect(userDashboardSource).not.toContain("animate-in fade-in-50 duration-200 transition-all");
    expect(userDashboardSource).toContain("border-warning/30 bg-warning/10");
  });

  it("all 13 CSS themes + System Default expose semantic tokens paired with P1-A Today classes", () => {
    expect(AVAILABLE_THEMES).toHaveLength(14);
    const themesDir = path.join(FRONTEND_SRC, "styles/themes");

    for (const entry of AVAILABLE_THEMES.filter((t) => t.id !== "system")) {
      const css = fs.readFileSync(path.join(themesDir, `${entry.id}.css`), "utf8");
      const tokens = parseCssThemeTokens(css);
      for (const token of [
        "success",
        "success-foreground",
        "warning",
        "warning-foreground",
        "info",
        "info-foreground",
        "destructive",
        "destructive-foreground",
      ]) {
        expect(tokens[token], `${entry.id}.css missing --${token}`).toBeTruthy();
      }
    }
  });

  it("renders DailyProgress, StreakSummary, NextAction, TodayRoutines, and DailyCloseoutModal using semantic tokens & tabular-nums", () => {
    const progressHtml = renderToStaticMarkup(
      <DailyProgress
        focusMinutes={20}
        targetMinutes={30}
        progressPercent={67}
        remainingMinutes={10}
        adaptiveTarget={{
          status: "recommended",
          direction: "decrease",
          currentTargetMinutes: 30,
          proposedTargetMinutes: 25,
          adaptiveTargetEnabled: true,
          recommendationId: "rec-dec",
          recommendationStatus: "generated",
          summary: "Consider easing today's target to 25m",
          explanation: "Based on recent pace.",
          badgeText: "-5m Suggestion",
          evidence: { minTargetMinutes: 15, maxTargetMinutes: 90, medianFocusMinutes: 20 },
        }}
      />
    );
    expect(progressHtml).toContain("bg-warning/10");
    expect(progressHtml).toContain("text-warning-foreground");
    expect(progressHtml).toContain("tabular-nums");
    expect(progressHtml).toContain("motion-safe:transition-[width]");
    expect(progressHtml).not.toContain("bg-gradient-");
    expect(progressHtml).not.toContain("amber-");

    const streakHtml = renderToStaticMarkup(
      <StreakSummary streakDays={5} focusMinutes={20} targetMinutes={30} />
    );
    expect(streakHtml).toContain("text-warning");
    expect(streakHtml).toContain("tabular-nums");
    expect(streakHtml).not.toContain("amber-");

    const nextCompletedHtml = renderToStaticMarkup(
      <MemoryRouter>
        <NextAction
          nextTask={null}
          todayTasks={[{ _id: "t1", status: "completed" }]}
          completedTasks={[{ _id: "t1", status: "completed" }]}
          goals={[]}
          onStartFocus={vi.fn()}
          onOpenQuickAdd={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(nextCompletedHtml).toContain("bg-success/10 text-success");
    expect(nextCompletedHtml).toContain("tabular-nums");

    const routinesRefreshErrorHtml = renderToStaticMarkup(
      <MemoryRouter>
        <TodayRoutines
          occurrences={[{ id: "occ-1", title: "Morning", status: "pending", totalSteps: 1, steps: [{ id: "s1", status: "pending" }] }]}
          refreshError="Timeout"
          onRetry={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(routinesRefreshErrorHtml).toContain("border-warning/30 bg-warning/10");
    expect(routinesRefreshErrorHtml).toContain("tabular-nums");

    const closeoutHtml = renderToStaticMarkup(
      <MemoryRouter>
        <DailyCloseoutModal
          open={true}
          onOpenChange={vi.fn()}
          todayTasks={[
            { _id: "t1", title: "Finish proposal", status: "todo", priority: "high" },
            { _id: "t2", title: "Done item", status: "completed", priority: "low" },
          ]}
          completedTasks={[{ _id: "t2", title: "Done item", status: "completed", priority: "low" }]}
          progress={{ focusMinutes: 45 }}
          streak={{ streakDays: 4 }}
          goals={[]}
        />
      </MemoryRouter>
    );
    expect(closeoutHtml).toContain("text-success");
    expect(closeoutHtml).toContain("text-info");
    expect(closeoutHtml).toContain("text-warning");
    expect(closeoutHtml).toContain("bg-destructive/10 text-destructive");
    expect(closeoutHtml).toContain("tabular-nums");
    expect(closeoutHtml).not.toMatch(/\b(emerald|amber|red|blue)-\d{2,3}\b/);
  });

  it("TodayTaskItem exposes accessible checkbox labels, tabular estimate, and touch/keyboard Focus button", () => {
    const activeHtml = renderToStaticMarkup(
      <TodayTaskItem
        task={{
          _id: "t-active",
          title: "Write architecture notes",
          status: "todo",
          priority: "high",
          estimatedMinutes: 30,
        }}
        goalObj={{ _id: "g1", title: "System Design" }}
        onToggleStatus={vi.fn()}
        onStartFocus={vi.fn()}
      />
    );
    expect(activeHtml).toContain('aria-label="Mark Write architecture notes as completed"');
    expect(activeHtml).toContain('aria-pressed="false"');
    expect(activeHtml).toContain('aria-label="Focus on Write architecture notes"');
    expect(activeHtml).toContain("opacity-100");
    expect(activeHtml).toContain("[@media(hover:hover)]:group-focus-within:opacity-100");
    expect(activeHtml).toContain("focus-visible:opacity-100");
    expect(activeHtml).toContain("tabular-nums");

    const doneHtml = renderToStaticMarkup(
      <TodayTaskItem
        task={{ _id: "t-done", title: "Completed item", status: "completed" }}
        onToggleStatus={vi.fn()}
        onStartFocus={vi.fn()}
      />
    );
    expect(doneHtml).toContain('aria-label="Mark Completed item as incomplete"');
    expect(doneHtml).toContain('aria-pressed="true"');
    expect(doneHtml).toContain("text-success");
  });

  it("TodayRoutineItem uses native accessible buttons for headers, checkboxes, skip, and expanded step rows", () => {
    const singleDoneHtml = renderToStaticMarkup(
      <MemoryRouter>
        <TodayRoutineItem
          occurrence={{
            id: "occ-single",
            title: "Hydrate & Plan",
            status: "completed",
            totalSteps: 1,
            steps: [{ id: "step-1", title: "Drink water", status: "completed" }],
          }}
          onCompleteStep={vi.fn()}
          onSkipOccurrence={vi.fn()}
          onUnskipOccurrence={vi.fn()}
          onStartFocusStep={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(singleDoneHtml).toContain('aria-label="Mark Hydrate &amp; Plan as incomplete"');
    expect(singleDoneHtml).toContain('aria-pressed="true"');
    expect(singleDoneHtml).toContain("bg-success text-success-foreground");

    const singlePendingHtml = renderToStaticMarkup(
      <MemoryRouter>
        <TodayRoutineItem
          occurrence={{
            id: "occ-single-active",
            title: "Morning Review",
            status: "pending",
            totalSteps: 1,
            steps: [{ id: "step-1", title: "Plan", status: "pending" }],
          }}
          onCompleteStep={vi.fn()}
          onSkipOccurrence={vi.fn()}
          onUnskipOccurrence={vi.fn()}
          onStartFocusStep={vi.fn()}
        />
      </MemoryRouter>
    );
    expect(singlePendingHtml).toContain('aria-label="Skip Morning Review for today"');
    expect(singlePendingHtml).toContain("opacity-100 [@media(hover:hover)]:opacity-0");
    expect(singlePendingHtml).toContain('aria-label="Start Focus on Morning Review"');

    const multiExpandedHtml = renderToStaticMarkup(
      <MemoryRouter>
        <TodayRoutineItem
          occurrence={{
            id: "occ-multi",
            title: "Evening Shutdown",
            status: "in_progress",
            totalSteps: 2,
            completedSteps: 1,
            steps: [
              { id: "step-a", title: "Close tabs", status: "completed", estimatedMinutes: 5 },
              { id: "step-b", title: "Prep tomorrow", status: "pending", estimatedMinutes: 10 },
            ],
          }}
          initiallyExpanded={true}
          onCompleteStep={vi.fn()}
          onSkipOccurrence={vi.fn()}
          onUnskipOccurrence={vi.fn()}
          onStartFocusStep={vi.fn()}
        />
      </MemoryRouter>
    );

    expect(multiExpandedHtml).toContain('aria-expanded="true"');
    expect(multiExpandedHtml).toContain('aria-controls="routine-steps-occ-multi"');
    expect(multiExpandedHtml).toContain('id="routine-steps-occ-multi"');
    expect(multiExpandedHtml).toContain('aria-label="Collapse Evening Shutdown checklist"');
    expect(multiExpandedHtml).toContain('aria-label="Mark step Close tabs as incomplete"');
    expect(multiExpandedHtml).toContain('aria-label="Mark step Prep tomorrow as completed"');
    expect(multiExpandedHtml).toContain('aria-label="Start Focus on step Prep tomorrow"');
    // Multi-step header and checklist steps must not fall back to clickable <div> wrappers
    expect(multiExpandedHtml).not.toMatch(/<div[^>]*cursor-pointer/);
  });

  it("TodayTaskItem and TodayRoutineItem button handlers fire expected callbacks without nested click leakage", async () => {
    const findElement = (node, predicate) => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) {
        for (const child of node) {
          const hit = findElement(child, predicate);
          if (hit) return hit;
        }
        return null;
      }
      if (predicate(node)) return node;
      return node.props?.children ? findElement(node.props.children, predicate) : null;
    };

    vi.resetModules();
    const hookState = { values: [], idx: 0 };
    vi.doMock("react", async () => {
      const actual = await vi.importActual("react");
      return {
        ...actual,
        default: {
          ...actual,
          memo: (c) => c,
          useState: (init) => {
            const i = hookState.idx++;
            if (!(i in hookState.values)) {
              hookState.values[i] = typeof init === "function" ? init() : init;
            }
            return [
              hookState.values[i],
              (upd) => {
                hookState.values[i] =
                  typeof upd === "function" ? upd(hookState.values[i]) : upd;
              },
            ];
          },
        },
        useState: (init) => {
          const i = hookState.idx++;
          if (!(i in hookState.values)) {
            hookState.values[i] = typeof init === "function" ? init() : init;
          }
          return [
            hookState.values[i],
            (upd) => {
              hookState.values[i] =
                typeof upd === "function" ? upd(hookState.values[i]) : upd;
            },
          ];
        },
      };
    });
    vi.doMock("react-router-dom", () => ({
      useNavigate: () => vi.fn(),
    }));

    const { default: HookedTaskItem } = await import("../components/TodayTaskItem.jsx");
    const onToggleStatus = vi.fn();
    const onStartTaskFocus = vi.fn();
    hookState.idx = 0;
    const taskTree = HookedTaskItem({
      task: { _id: "t-1", title: "Draft brief", status: "todo" },
      goalObj: null,
      parentTitle: null,
      onToggleStatus,
      onStartFocus: onStartTaskFocus,
    });

    const taskCheckBtn = findElement(
      taskTree,
      (el) => el.type === "button" && el.props?.["aria-label"] === "Mark Draft brief as completed"
    );
    const taskFocusBtn = findElement(
      taskTree,
      (el) => el.props?.["aria-label"] === "Focus on Draft brief"
    );
    expect(taskCheckBtn).toBeTruthy();
    expect(taskFocusBtn).toBeTruthy();

    taskCheckBtn.props.onClick();
    taskFocusBtn.props.onClick();
    expect(onToggleStatus).toHaveBeenCalledWith("t-1", "todo");
    expect(onStartTaskFocus).toHaveBeenCalledWith(
      expect.objectContaining({ _id: "t-1", title: "Draft brief" })
    );

    // Exercise TodayRoutineItem semantic buttons via minimal hook harness
    hookState.values.length = 0;
    hookState.idx = 0;
    const onCompleteStep = vi.fn().mockResolvedValue(true);
    const onSkipOccurrence = vi.fn().mockResolvedValue(true);
    const onStartFocusStep = vi.fn();

    const step = { id: "s1", title: "Deep check", status: "pending", estimatedMinutes: 10 };
    const multiOcc = {
      id: "occ-click",
      title: "Evening Shutdown",
      status: "pending",
      totalSteps: 2,
      completedSteps: 0,
      steps: [
        step,
        { id: "s2", title: "Tomorrow plan", status: "pending", estimatedMinutes: 5 },
      ],
    };

    const { default: HookedRoutineItem } = await import("../components/TodayRoutineItem.jsx");
    const renderRoutine = (occ, expandedInit = false) => {
      hookState.idx = 0;
      return HookedRoutineItem({
        occurrence: occ,
        initiallyExpanded: expandedInit,
        onCompleteStep,
        onSkipOccurrence,
        onUnskipOccurrence: vi.fn(),
        onStartFocusStep,
      });
    };

    let tree = renderRoutine(multiOcc, false);
    const headerBtn = findElement(
      tree,
      (el) => el.type === "button" && el.props?.["aria-expanded"] === false
    );
    expect(headerBtn).toBeTruthy();
    headerBtn.props.onClick();

    // Re-render after header button toggles expanded state to true
    tree = renderRoutine(multiOcc, false);
    expect(
      findElement(tree, (el) => el.type === "button" && el.props?.["aria-expanded"] === true)
    ).toBeTruthy();

    const stepToggleBtn = findElement(
      tree,
      (el) =>
        el.type === "button" && el.props?.["aria-label"] === "Mark step Deep check as completed"
    );
    const stepFocusBtn = findElement(
      tree,
      (el) =>
        el.type === "button" && el.props?.["aria-label"] === "Start Focus on step Deep check"
    );
    const skipBtn = findElement(
      tree,
      (el) => el.type === "button" && el.props?.["aria-label"] === "Skip Evening Shutdown for today"
    );

    await stepToggleBtn.props.onClick();
    expect(onCompleteStep).toHaveBeenCalledWith("occ-click", "s1", true);

    stepFocusBtn.props.onClick();
    expect(onStartFocusStep).toHaveBeenCalledWith(multiOcc, step);

    await skipBtn.props.onClick();
    expect(onSkipOccurrence).toHaveBeenCalledWith("occ-click");
  });
});

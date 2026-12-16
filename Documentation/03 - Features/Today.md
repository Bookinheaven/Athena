# Today

The Today dashboard (`/dashboard`) serves as the operational command center for the current day. It aggregates immediate tasks, surfaces the primary Next Action, and visualizes daily progress against focus targets.

## Responsive Desktop Layout (`UserDashboard.jsx`)
- **Container Width:** Uses `w-full max-w-[1440px] mx-auto` with breakpoint-scaled horizontal padding (`px-5 sm:px-7 md:px-10 2xl:px-14`), preserving `40px` side padding across conventional `1280px–1440px` laptop viewports (`976px`–`1062px` inner width with expanded sidebar) while expanding desktop workspace utilization up to `1440px` (`56px` side padding at `2xl+`, `1328px` inner width on `1920px`).
- **Internal Grid Proportions:** Keeps an **8:4** ratio on `DailyProgress` / `StreakSummary` (`lg:col-span-8` / `lg:col-span-4`), `min-w-0` grid track guards against overflow, and a **~67% / ~33%** split (`lg:col-span-7 xl:col-span-8` primary execution column paired with `lg:col-span-5 xl:col-span-4 lg:sticky lg:top-8` **Day at a Glance** secondary rail on desktop; stacked chronologically after tasks on mobile).
- **Readable Measure (`NextAction.jsx`):** Expands hero title capacity cleanly (`max-w-3xl flex-1`) while capping multi-line descriptions at `max-w-2xl` so wide `1920px` displays stay comfortable to read.

---
## Data Model & Derivation (`useTodayData.js`)

Today does not maintain a dedicated database table. Instead, it aggregates data dynamically across multiple services:
1. `taskService.getTasks()`: Fetches all user tasks.
2. `streakService.fetchStreak()`: Fetches active streak status and daily target.
3. `sessionService.getTodaysInsights()`: Fetches aggregated focus time and distraction counts for the day.

```mermaid
graph TD
    Tasks[All User Tasks] --> Filter{plannedDate == Today}
    Filter -->|Yes| TodayTasks[Today's Tasks]
    TodayTasks --> Sort[Sort by order]
    Sort --> NextAction[Next Action Derivation]
    Sort --> CompletedCount[Completed vs Remaining]
    
    Streak[Streak Service] --> Target[Daily Focus Target]
    Insights[Today's Insights] --> FocusTime[Recorded Focus Minutes]
    Target & FocusTime --> ProgressRing[Daily Progress %]
```

---

## Functional Components

### 1. Today's Planned Tasks (`TodayWork.jsx` & `TodayTaskItem.jsx`)
- **Filter Rule:** `isActionableTodayTask(task, excludedParentIds)` matching product-date rules and excluding decomposed container parents.
- **Ordering:** Preserves `task.order` ascending within **active** tasks first, followed by a collapsible **"Completed today (N)"** section (collapsed by default when active tasks remain and `N > 3`; visible otherwise).
- **Quick Add & Row Actions:** Inline quick-add supports `Escape` dismissal, optional priority (`low`/`medium`/`high`) and estimate (`15m`/`25m`/`45m`) pills, and draft retention on failure. Task rows expose accessible completion toggle, **Focus**, **Unplan from Today** (`plannedDate: null, customPlannedDate: null`), and **Open in Planner** (`/planner?tab=tasks&taskId=...`).

### 2. Next Action Derivation (`NextAction.jsx`)
- Automatically derived as the first task in `todayTasks` where `status !== "completed"` and `status !== "cancelled"`.
- Resolves goal references across string IDs, ObjectIds, and populated objects, displays parent subtask context (`parentTitle`) and duration estimates (`~Xm`), and provides **Start Focus** alongside **Mark Done** (sharing `useTodayData.handleToggleTaskStatus` and `TaskHierarchyConfirmDialog`).

### 3. Focus Target & Progress
- Displays `streak.dailyTargetMinutes` (default: 25 minutes) and accumulated `streak.focusMinutes` in `DailyProgress.jsx`, with compact expandable `Adjust` controls when an adaptive target recommendation is active (`Accept` and `Dismiss` stay directly accessible).
- Computes progress percentage: $\min(100, \text{round}((\text{focusMinutes} / \text{targetMinutes}) \times 100))$.
- Distinguishes missing initial `streak` / `insights` loads (`isUnavailable`) from preserved background refresh failures (`refreshError`), preventing zeroed-out placeholders on API failures.

### 4. Day at a Glance (`DayAtAGlance.jsx` & `utils/daySummary.js`)
- Secondary sticky summary card (rendered after execution lists on mobile) consolidating:
  - **Remaining Workload**: Sums `estimatedMinutes` across incomplete tasks and unrepresented incomplete routine steps/occurrences (`computeDayWorkloadSummary`), flagging missing estimates explicitly and avoiding double counting.
  - **Daily Focus Goal**: Tracks remaining daily focus minutes independently from estimated task workload.
  - **Completion Mix**: Compact task and routine completion ratios shown only for active collections.
  - **Focus Reflection**: Summarizes completed sessions, focus blocks, and longest stretch from `sessionService.getTodaysInsights()`.

### 5. Direct Focus Handoff & Daily Closeout
- Top-level `TodayHeader.jsx` exposes `New Task` (activating, scrolling to, and focusing the inline quick-add input in `TodayWork.jsx`) and `Wrap Up Today` (`DailyCloseoutModal`, accessible even when 0 tasks are planned).
- Clicking **Start Focus** on any task triggers:
  ```javascript
  navigate("/focus-page", {
    state: {
      taskIds: [task._id],
      title: task.title,
      source: "today",
      plannedDuration: 25 * 60,
    }
  });
  ```
- **Invariant:** Session creation is owned strictly by the [[Focus Runtime]] after navigation, completely eliminating duplicate session initialization races.

---

## Current Known Limitations

- **Overdue Task Invisibility:** If a task was planned for yesterday and left uncompleted, `new Date(task.plannedDate).toDateString() === todayStr` evaluates to `false`. As a result, **overdue tasks vanish from Today** unless viewed in [[Planner]]. Resolving this is part of the planned work in [[Product Decisions]].

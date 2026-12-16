# History V2

The **History** subsystem represents the definitive, chronological audit of actual work accomplished over time, contrasting planned intentions with ground-truth execution.

---

## Architectural Purpose

While [[Planner]] represents future intention and [[Focus]] represents present execution, **History represents past reality**.

It serves as the historical source of truth for:
* **True Focus Execution:** Exact elapsed focus seconds, pauses, and segmented intervals.
* **Plan vs. Reality:** Planned tasks and durations compared against actual completed work.
* **Habit Consistency:** Day-by-day outcome states evaluated against daily focus targets.
* **Qualitative Reflections:** Mood ratings, focus scores, and logged distraction notes.

---

## Core Components of History V2

### 1. Monday-First Interactive Calendar Grid
* **Monday-First Interactive Calendar Grid:** All calendar days and date ranges are parsed and queried using local product dates (`YYYY-MM-DD`), preventing timezone boundary shifts that traditionally shift late-night sessions into adjacent dates.
* **Month-to-Month Navigation:** Smooth pagination across calendar months and interactive selection across visible adjacent-month cells (`handleSelectDate` synchronizes `currentYear`/`currentMonth` automatically).
* **Accessible Calendar Semantics & Non-Color Indicators:** Calendar day cells expose `aria-pressed`, `aria-current="date"`, and descriptive `aria-label` status/count summaries, pairing semantic theme tokens (`success`, `warning`, `destructive`, `info`) with distinct shapes/borders (`Done`, `Partial`, `Missed`) in both day cells and the legend.

### 2. Day State Evaluation Model
Every calendar day is deterministically evaluated into one of four states:
* **Successful (Green):** User achieved $\ge 80\%$ task completion or met/exceeded their daily focus target.
* **Partial (Yellow):** User engaged in focus sessions or partially completed tasks without reaching the target threshold.
* **Missed / Failed (Red):** Planned tasks were scheduled, but no work was executed, or the day was abandoned without meeting minimum requirements.
* **Neutral (Gray / Rest Day):** Days with no planned commitments or designated rest days. These days never deduct freezes or penalize the user's streak.

### 3. Selected Day Summary
* **Plan Outcome Metrics:** Total planned tasks, completed tasks, and schedule blocks for the selected day.
* **Focus Telemetry:** Real-time accumulation of focus minutes, break minutes, and completed session counts.
* **Clear Separation:** Telemetry and planning are kept distinct to prevent misleading scores on rest days or ad-hoc focus days.

### 4. Inline Session Breakdown List
Clicking any session row expands an inline detail drawer with complete telemetry:
* **Duration:** Actual focus minutes vs. planned duration.
* **Outcome Badge:** Completed, Partial, or Abandoned.
* **Scheduled Block Badge & Title Resolution:** Detects scheduled sessions via `scheduleSnapshot.scheduleBlockId` (as well as legacy `scheduleSnapshot.blockId` / `session.scheduleBlockId`) and resolves display titles in precedence order: `session.title`, `session.tasks[0].snapshotTitle`, `session.routineTitle`, legacy `scheduleSnapshot.taskTitle`, and `"Untitled Session"`.
* **Segments & Pauses:** Count of focus/break intervals and pause events.
* **Session Reflection:** Post-session mood rating (1–5), focus depth score (1–5), and qualitative distraction reflections.

### 5. Task Occurrence Audit
* Preserves immutable snapshots (`taskSnapshot.title`, `snapshotTitle`, case-insensitive priority, and `~Xm` estimated duration metadata) of every task planned or completed on that date, guaranteeing historical auditability even if the canonical task is later edited or deleted.

### 6. Data Reliability, Caching & Error Isolation
* **Independent Caches & Refetch Ownership (`useDayHistory`, `useMonthlyHistory`):** Task occurrences (`${userId}:${selectedDate}`), focus sessions (`${userId}:${selectedDate}:${page}:${completionType}:${taskId}`), and monthly rollups (`${userId}:${year}-${month}`, invalidated on both `APP_EVENTS.TASKS_CHANGED` and `APP_EVENTS.ROUTINES_CHANGED`) load and cache independently so session pagination or outcome filtering never refetches occurrences.
* **Granular Failure & Partial-State Handling:** Monthly overview cards show loading skeletons on initial fetch and explicit `—` unavailable placeholders + Retry on failure; Task Occurrences and Focus Sessions expose independent error and background-refresh banners with per-section Retry while keeping `HistoryFilters` visible and preserving cached data during failed refreshes; and `"Neutral Day"` renders only when occurrences, sessions, and monthly routine status all loaded authoritatively with zero commitments (showing an explicit unavailable state with Retry if monthly history failed).
* **Authoritative Daily Focus Totals:** `SelectedDaySummary` relies on authoritative monthly day rollups and renders `focus total unavailable` rather than summing incomplete filtered or multi-page session slices when monthly day stats are unavailable.

### 7. Accessibility, Theme Unification & Responsive Polish
* **Responsive Layout & Narrow Wrapping:** Uses the shared `max-w-[1440px]` responsive container (`px-5 sm:px-7 md:px-10 2xl:px-14`), a two-column desktop split (`minmax(260px,280px)` calendar + `minmax(0,1fr)` journal), and wrapping header/summary/filter controls cleanly down to `360px` without horizontal overflow or nested scrolling.
* **Session List & Filter Controls:** Expandable session headers use native `<button type="button">` elements with `aria-expanded`, `aria-controls`, visible `:focus-visible` rings, explicit pagination `aria-label`s, and a Tasks-Sort-style `@/components/ui/dropdown-menu` pill trigger + `@/components/ui/button` reset controls in `HistoryFilters`.
* **Theme & Motion Consistency:** Every History component uses Athena semantic theme tokens (`success`, `warning`, `destructive`, `info`), omits unnecessary `backdrop-blur-*` washes, and guards animations/transitions with `motion-safe:`.

### 8. Routine Journal Integration, Breakdown & Context-Aware Empty States
* **Routine Outcomes Section (`useDayHistory`, `RoutineOccurrenceList`):** Fetches routine occurrences via `routineService.getOccurrencesByDate(date)` into an independent `${userId}:${selectedDate}` cache with isolated loading/error/refresh-error/retry states (unaffected by session pagination or filtering), displaying verified status (`Completed`, `Skipped`, `Missed`, `Partial`, `Pending`, or `Status unavailable`), step completion counts, target time, and estimated duration alongside Planned Tasks.
* **Detailed Session Breakdown (`SessionExpandedDetail`):** Renders pause counts and total pause duration, individual `pauseEvents` (showing reason when present without fabricating defaults, timestamps, and duration), deduplicated `session.tasks` / `session.todos` links with non-fabricated `allocatedFocusSeconds` durations, and distinct `feedback` / `distractions` / `distractionsNotes` / `notes` blocks.
* **Context-Aware Empty States (`EmptyState`):** Distinguishes upcoming unplanned dates (`future_unplanned`: `"Nothing Scheduled Yet"`), planned days with zero sessions (`plan_no_sessions`: `"No Sessions Executed"`), filtered zero-result session states (retaining `HistoryFilters`), and verified neutral past/today days (`no_plan`: `"Neutral Day"`), while never showing empty states for errored slices.

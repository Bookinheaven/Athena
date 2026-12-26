# Athena AI — M0-B: Data Accuracy & Semantic Corrections Report

> **Status:** Complete & Verified  
> **Scope:** Data accuracy, semantic accounting, timezone-aware scheduling fallback, stale test fixture fix, and explicit schedule-block ownership helpers.  
> **Schema Migrations:** **None** (no schema changes required; `npm run db:check` passes cleanly).  
> **Out of Scope:** No LLM, AI provider, agent, or M1 implementation started.

---

## 1. Summary of Issues, Root Causes & Authoritative Sources

### 1.1 Actual vs. Planned Focus & Break Duration (High)
- **Root cause:**
  - `backend/repositories/sessionRepository.js` (`findUserSessionDashboardSummaries`) summed `session_segments.total_duration_seconds` (**planned** duration) into `actualFocusDuration` and `actualBreakDuration`.
  - `backend/utils/transformSessionForDashboard.js` summed `h.totalDuration` (**planned** duration) into `actualFocusDuration` and `actualBreakDuration`.
  - Dev DB verification across `494` sessions (`484` completed, `10` abandoned) confirmed `0` drift between `sessions.total_focus_seconds` and `SUM(session_segments.duration_seconds WHERE type = 'focus')`, and `10` sessions where actual elapsed differed from planned duration.
- **Authoritative data source:** `session_segments.duration_seconds` (aggregated monotonically into `sessions.total_focus_seconds` and `sessions.total_break_seconds` by `computeSegmentTotalsFromDb`), falling back to `sessions.total_focus_seconds` / `total_break_seconds` only when a session has zero segment rows.
- **Before vs. After:**

| Field | Before | After |
|---|---|---|
| `actualFocusDuration` | Sum of planned `total_duration_seconds` (focus) | Sum of actual elapsed `duration_seconds` (focus), or `sessions.total_focus_seconds` if no segment rows |
| `actualBreakDuration` | Sum of planned `total_duration_seconds` (break) | Sum of actual elapsed `duration_seconds` (break), or `sessions.total_break_seconds` if no segment rows |
| `plannedFocusDuration` | `sessions.plannedDurationSeconds` (ignored segment plans) | Sum of `total_duration_seconds` (focus), or `sessions.plannedDurationSeconds` if no focus segment rows |
| `plannedBreakDuration` | Hardcoded `0` in dashboard summary | Sum of `total_duration_seconds` (break), or `0` if no segment rows |

### 1.2 Task Completion Accounting (High)
- **Root cause:**
  - `sessionRepository.js` (`findUserSessionDashboardSummaries`) hardcoded `todosCompleted: todoCount` and `todosTotal: todoCount`, implying every attached task was completed regardless of outcome.
  - `sessionRepository.js` (`hydrateSession`) hardcoded `status: "Completed"` on every item in `session.todos`.
  - `generateInsights.js` averaged `s.todosCompleted || 0` across all sessions, counting unknown outcomes as `0` (and previously as `todoCount`).
- **Authoritative data source:** `sessions.session_task_outcome` paired with `sessions.completion_type` (never inferred from mutable current `tasks.status` or from task count alone).
- **Before vs. After:**

| Scenario (`todoCount > 0`) | `todosCompleted` Before | `todosCompleted` After | `todoCompletionStatus` | Hydrated `todos[].status` |
|---|---|---|---|---|
| `completionType = 'completed'` & `sessionTaskOutcome = 'completed'` | `todoCount` | `todoCount` | `"completed"` | `"Completed"` |
| `sessionTaskOutcome = 'partially_completed'` | `todoCount` | `null` (per-task counts not stored) | `"partially_completed"` | `"Partially Completed"` |
| `sessionTaskOutcome = 'not_completed'` | `todoCount` | `0` | `"not_completed"` | `"Not Completed"` |
| `completionType = 'abandoned'` or `'skipped'` (no explicit `sessionTaskOutcome`) | `todoCount` | `null` (not inferred from termination) | `"abandoned"` / `"skipped"` | `"Unknown"` |
| `sessionTaskOutcome = null` (unavailable) | `todoCount` | `null` (unknown) | `"unknown"` | `"Unknown"` |
| `todoCount === 0` | `0` | `0` | `"none"` | `[]` |

- `generateInsights.js`: `avgTodosCompleted` now averages **only sessions with known numeric `todosCompleted !== null`**, returning `"0.0"` when none exist (preserving string return contract).
- **Historical limitation:** Athena persists a single session-level `sessions.session_task_outcome` rather than per-task outcomes in `session_tasks`. Multi-task sessions therefore share that session-level outcome, and historical sessions with `session_task_outcome IS NULL` are represented honestly as `null` / `"unknown"`.

### 1.3 Insight Time-Window Consistency (Medium)
- **Root cause:** `backend/utils/generateInsights.js` aggregated **all-time** session history into `focusTrends`, whereas `dailyComparison.thisWeek`, `moodTrend`, and `sessionsByDay` were scoped to the trailing 7-day window (`thisWeekStart..todayProductDate` in the user's IANA timezone).
- **Before vs. After:** `focusTrends` now strictly filters `pDate >= thisWeekStart && pDate <= todayProductDate` (`shiftProductDate(todayProductDate, -6)` through `todayProductDate`), matching `dailyComparison.thisWeek`, `moodTrend`, and `sessionsByDay` identically. Unrelated overall-slice KPIs (`kpis`, `focusVsBreakData`, `focusMoodData`, `topDistractions`, `completionRate`, `productivityScore`) remain unchanged.
- **Updated test expectation:** `backend/tests/sessionInsightsAnalytics.test.js:523` previously asserted `focusTime: 75` (`45` from `thisWeek` Wed + `30` from `lastWeek` Wed); updated to `45`.

### 1.4 Planned Task vs. Routine Accounting (Medium)
- **Root cause:** `backend/repositories/dailyStatsRepository.js` (`toDomainDailyStats`) aliased combined `row.totalPlanned` (tasks + routines) as `tasksPlanned: row.totalPlanned ?? 0`.
- **Database reality:** `daily_stats` persists combined `total_planned` and `effective_planned` columns only (no separate `tasks_planned` or `routines_planned` columns). No schema migration was added.
- **Before vs. After:**
  - `dailyStatsRepository.js`: Removed the misleading `tasksPlanned` alias from `toDomainDailyStats` and exposed `commitmentsPlanned: row.totalPlanned ?? 0` alongside `totalPlanned` and `effectivePlanned`.
  - `streakService.js` (`getMonthlyStats`): Continues computing task-only `tasksPlanned = Math.max(0, totalPlanned - routinesPlanned)` by subtracting non-archived `routine_occurrences` for each date, returning `routinesPlanned`, `routinesCompleted`, `routinesSkipped`, `routinesMissed`, and `commitmentsPlanned` separately.
  - `frontend/src/features/history/components/MonthlyCalendar.jsx`: Uses `tasksOnlyPlanned` when available and labels fallback combined totals `"commitments"` instead of `"tasks"`.
  - `frontend/src/features/history/components/DayCell.jsx`: Falls back cleanly to `commitmentsPlanned ?? totalPlanned ?? 0` when `tasksPlanned` is absent.
- **Historical limitation:** Because `daily_stats` stores combined `total_planned`, if historical `routine_occurrences` rows are missing or were purged without corresponding `daily_stats` recalculation, `tasksPlanned` in `getMonthlyStats` reflects the residual total (`totalPlanned - routinesPlanned`). True task-only reconstruction in that edge case would require a future schema column.

### 1.5 User-Timezone Schedule Date Fallback (Medium)
- **Root cause:** `backend/services/scheduleService.js` fell back to `start.toISOString().slice(0, 10)` (UTC date) when `data.date` was omitted, and `backend/controllers/scheduleController.js` did not forward `req.timezone` into `createScheduleBlock` or `getScheduleBlocks`.
- **Before vs. After:**
  - `scheduleController.js` now forwards `req.timezone` to `createScheduleBlock` and `getScheduleBlocks`.
  - `scheduleService.js` resolves timezone via `isValidTimezone(timezone) ? normalizeTimezone(timezone) : await resolveUserTimezone(userId)` (falling back safely to `"UTC"` if missing/invalid — never server local timezone).
  - Explicit `YYYY-MM-DD` dates are preserved verbatim; ISO timestamps normalize via `getProductDate(date, resolvedTimezone)`; omitted dates derive via `getProductDate(start, resolvedTimezone)`.
  - Verified across `Asia/Kolkata` (+5:30 ahead of UTC), `America/Los_Angeles` (-8/-7 behind UTC + DST boundary), explicit date override, invalid timezone, and missing timezone.

### 1.6 Existing Stale Test Fixture
- **Root cause:** `backend/tests/taskEstimationCompletion.test.js` hardcoded `plannedDate: "2026-12-16"` (with comment `today UTC = 2026-12-16`), causing it to evaluate as `"missed"` on `2026-12-21`.
- **Fix:** Because this suite runs against live PostgreSQL, Redis, and HTTP (no fake timers used across the backend), the fixture now computes `day1..day4` as explicit UTC offsets from execution day (`new Date().toISOString().slice(0, 10)`), preserving every assertion verbatim so it behaves identically on any calendar date.

### 1.7 Schedule-Block Ownership Follow-up
- **Audit of all callers:**
  - `scheduleBlockRepository.findById` → previously called by `sessionService.js:50`, `scheduleService.js:155`, `scheduleService.js:164` (plus internal test assertions).
  - `scheduleBlockRepository.findByTaskId` → zero production callers.
- **Hardening:**
  - Added explicit SQL-scoped `findByIdForUser(userId, blockId)` and `findByTaskIdForUser(userId, taskId)` in `backend/repositories/scheduleBlockRepository.js` (returning `null`/`[]` when `userId` or target ID is missing/invalid).
  - Updated `sessionService.js` (`_executeStart`), `scheduleService.js` (`getScheduleBlockById`, `updateScheduleBlock`), `taskHierarchyFoundation.test.js`, and `taskEstimationCompletion.test.js` to use `findByIdForUser(userId, ...)`.
  - **Removed** unscoped `findById` and `findByTaskId` from `scheduleBlockRepository.js` completely.

---

## 2. Files Changed

### Backend
- `backend/repositories/sessionRepository.js`
- `backend/utils/transformSessionForDashboard.js`
- `backend/utils/generateInsights.js`
- `backend/repositories/dailyStatsRepository.js`
- `backend/services/streakService.js`
- `backend/repositories/scheduleBlockRepository.js`
- `backend/services/sessionService.js`
- `backend/services/scheduleService.js`
- `backend/controllers/scheduleController.js`

### Frontend
- `frontend/src/features/history/components/MonthlyCalendar.jsx`
- `frontend/src/features/history/components/DayCell.jsx`

### Tests
- `backend/tests/m0bDataAccuracy.test.js` *(new — 5 PostgreSQL integration tests)*
- `backend/tests/sessionInsightsAnalytics.test.js` *(aligned `focusTrends` Wed assertion from `75` to `45`)*
- `backend/tests/taskEstimationCompletion.test.js` *(replaced hardcoded `2026-12-16..19` with deterministic UTC offsets)*

### Migrations
- **None.** `npm run db:check` passes cleanly.

---

## 3. API Contract Changes (Additive / Semantic Corrections)
- `GET /api/session/insights` & `sessionRepository.findUserSessionDashboardSummaries`:
  - `actualFocusDuration` & `actualBreakDuration` now report **actual elapsed seconds** (not planned).
  - Added `plannedBreakDuration` (populated from break segment plans) and `sessionTaskOutcome` / `todoCompletionStatus`.
  - `todosCompleted` is now `null` when task outcome is unavailable (`"unknown"`), and `0` on abandoned/skipped/not_completed/partially_completed sessions.
  - `focusTrends` is now aligned to the trailing 7-day window (`thisWeekStart..todayProductDate`).
- `sessionRepository.findByClientSessionId` / hydrated `session.todos[]`:
  - `status` is now `"Completed" | "Partially Completed" | "Not Completed" | "Unknown"` instead of hardcoded `"Completed"`.
- `dailyStatsRepository.toDomainDailyStats`:
  - Removed misleading `tasksPlanned` alias (which held combined tasks + routines) and added `commitmentsPlanned`. `GET /api/streak/monthly` continues exposing accurate reconstructed `tasksPlanned` alongside `routinesPlanned` and `commitmentsPlanned`.

---

## 4. Verification Results

| Check | Result | Exit |
|---|---|---:|
| Node syntax (`node --check` on all 10 changed/new backend JS files) | Passed | `0` |
| Drizzle consistency (`npm run db:check`) | `Everything's fine` | `0` |
| M0-B targeted backend suites (8 suites: `m0bDataAccuracy`, `m0aDataOwnership`, `sessionInsightsAnalytics`, `taskEstimationCompletion`, `sessionTodayInsights`, `sessionRepositoryOptimization`, `streakIncremental`, `focusAccountingTelemetry`) | **8/8 suites, 38/38 tests passed** | `0` |
| Remaining backend suites (22 suites under `backend/tests/*.test.js`) | **22/22 suites, 120/120 tests passed** | `0` |
| **Full backend total (all 30 suites)** | **30/30 suites, 158/158 tests passed, 0 failed** | `0` |
| Frontend ESLint (`MonthlyCalendar.jsx`, `DayCell.jsx`) | **0 errors, 0 warnings** | `0` |
| Frontend Vitest (`npm test -- --run`) | **55/55 files, 314/314 tests passed** (`4.00s`) | `0` |
| Frontend production build (`npm run build`) | **✓ built in `4.20s`** | `0` |

*(No test failures across backend or frontend.)*

---

## 5. Remaining Risks & Limitations
- **Per-task session outcomes:** `session_tasks` does not yet store individual per-task completion status; multi-task sessions share the single `sessions.session_task_outcome`.
- **Historical `daily_stats` task/routine split:** Without dedicated `tasks_planned` / `routines_planned` columns on `daily_stats`, `getMonthlyStats` depends on `routine_occurrences` remaining intact to separate tasks from routines.
- **Unbounded session insights read:** `GET /api/session/insights` still loads all historical session summaries in memory (rate-limited at `20/15m`).
- **Pre-existing non-M0-B items:** `GET /api/task-occurrences` without filters remains unbounded; `requestService.js` and Electron `authBroker.cjs` remain JSON-only without IPC abort forwarding (relevant to later AI milestones M1+).

Stopping after **M0-B** as requested.

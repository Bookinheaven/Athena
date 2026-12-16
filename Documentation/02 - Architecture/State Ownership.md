# State Ownership

A primary cause of regressions in productivity applications is ambiguous state ownership—where frontend caches and backend persistence disagree on the canonical entity. The platform enforces strict, non-overlapping ownership boundaries.

---

## State Ownership Matrix

| Entity | Primary Authority | In-Memory Representation | Local Durable Store | Backend Durable Store |
| :--- | :--- | :--- | :--- | :--- |
| **User Identity & Session** | `SessionAuthService` + `SessionStore` | `AuthContext` (`user`) | Web: `HttpOnly` cookie (`__Host-app_sid`/`app_sid`); Electron: native token | Redis (`sessionStore`) + PostgreSQL (`users`, `auth_sessions`) |
| **Focus Timer Clock** | `WallClockTimer` (Pure JS) | `useRef(WallClockTimer)` | None | PostgreSQL `sessions.duration_seconds` |
| **Focus State Machine** | `focusReducer.js` | `FocusContext` state | None | PostgreSQL `sessions` & `session_segments` |
| **Session Persistence** | `PersistenceQueue` | `useRef(PersistenceQueue)` | None | PostgreSQL `sessions` (via `PATCH /api/session/:id`) |
| **Tasks & Occurrences** | `TaskService` / `TaskOccurrenceService` | Feature hooks (`useState`) | None | PostgreSQL `tasks` & `task_occurrences` |
| **Routines & Occurrences** | `RoutineService` | Feature hooks (`useState`) | None | PostgreSQL `routines*` & `routine_occurrences*` |
| **Schedule Blocks** | `ScheduleService` | `useTimeline` hook | None | PostgreSQL `schedule_blocks` |
| **Streaks & Daily Stats** | `StreakService` | Derived summary (`useTodayData`) | None | PostgreSQL `streaks`, `daily_stats` |
| **Adaptive Target Recommendations** | `StreakService` + `targetEngine` | `useTodayData` (`adaptiveTarget`) | None (session-scoped toast dismissals only) | PostgreSQL `adaptive_recommendations`, `adaptive_shadow_recommendations` |
| **Theme Token** | User Profile (`users.theme`) | `ThemeContext` | `localStorage: app-theme_<userId>` | PostgreSQL `users.theme` |
| **Sidebar State** | Local Workspace Cache | `useUIStore` (Zustand) | `localStorage: app_sidebar_collapsed_<userId>` | None (Local only) |
| **Custom Workspace Layout** | Local Workspace Cache | `useState` | `localStorage: focus_custom_layout_v3_<userId>` | None (Local only) |

---

## Detailed Component Ownership

### 1. Timer Clock vs. UI Rendering
- **Authoritative Clock:** `WallClockTimer` in `frontend/src/features/focus/runtime/TimerClock.js`.
  - Holds `_startTime` and accumulated `_baseMs`.
  - Calculates elapsed milliseconds on demand via `getElapsedMs(now)`.
- **Display Adapter:** `useFocusTimer.js` runs `requestAnimationFrame` for UI updates; background tab throttling loses zero elapsed state because `getElapsedMs()` reads OS wall time directly.

### 2. Focus Reducer vs. Backend Database
- **Reducer Authority:** `focusReducer.js` owns the canonical session lifecycle phase (`IDLE`, `LOADING`, `RUNNING`, `PAUSED`, `COMPLETED`).
- **Effect Dispatch & Queue Protection:** Declarative effects trigger `PersistenceQueue` HTTP calls (`POST`/`PATCH /api/session`), with client-generated `clientSessionId` and `checkpointRevision` monotonicity guards.

### 3. Task State vs. Session Tasks
- Global completion lives on `tasks` and `task_occurrences` (`product_date`).
- Starting a session writes immutable task metadata (`snapshot_title`, `snapshot_priority`) into `session_tasks`. Explicit post-session task outcomes update `task_occurrences` / `tasks` via `POST /api/session/:id/task-outcome`.

### 4. Theme & Appearance
- **Write Path:** Optimistic update in `ThemeContext` -> sets `document.documentElement.dataset.theme` -> caches in user-scoped `localStorage` (`app-theme_<userId>`) -> asynchronously persists via `userService.updateSettings({ theme })` to PostgreSQL `users.theme`.
- **Read Path on Boot:** Fast-read from user-scoped `localStorage` to avoid flash-of-unstyled-content (FOUC), then reconciled against `/api/auth/me` user settings.

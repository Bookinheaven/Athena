# Persistence and Recovery

This document details how the platform guards against data loss across network disruptions, browser crashes, and route transitions.

---

## 1. Route Persistence
- `FocusProvider` wraps `<AppShell />` at the root of `UserLayout.jsx`.
- When users transition between client routes (`/focus-page`, `/planner`, `/dashboard`, `/settings`), React does not unmount the execution context.
- In-flight timers and unsaved notes continue executing uninterrupted.

---

## 2. Active Session Recovery on Crash / Reload
When a client machine reboots or refreshes mid-session:

```mermaid
sequenceDiagram
    autonumber
    Client->>FocusRuntime: Mount UserLayout on fresh reload
    FocusRuntime->>API: GET /api/session/active
    API->>DB: Find Session { userId, status: "active" }
    DB-->>API: Active Session document
    API-->>FocusRuntime: 200 OK { session }
    Note over FocusRuntime: Restores state, recalculates elapsed time
    Note over FocusRuntime: Enforces status: PAUSED
    FocusRuntime-->>Client: Displays recovered session with Resume prompt
```

- **Safety Invariant:** Recovered sessions always load in a `PAUSED` state. The timer never starts running invisibly upon page reload; the user must explicitly click Resume.

### Pause-Aware Elapsed Time Recovery (`segmentUtils.recoverElapsed`)
1. **Completed Segments (`completedAt` present):** Preserve the actual recorded duration (`elapsedAtPause` or recorded positive `duration`; and `0..totalDuration` for skipped breaks), falling back to `totalDuration` only when a completed focus segment lacks recorded duration data. Note: UI early termination uses `EVENTS.DISCARD` (`completionType: 'abandoned'`, keeping `completedAt: null` and snapshotting partial `duration`); natural full completion uses `EVENTS.SEGMENT_COMPLETE` once wall-clock timer reaches `totalDuration`.
2. **Paused Active Segment (open `pauseEvents` entry OR active recovery freeze):**
   - If an open user pause event (`!endTime` with valid `startTime >= startedAt`) exists, the active window closes at `openPause.startTime`, subtracting closed pauses in `[startedAt, openPause.startTime]`, and `focusReducer` restores `pauseStartedAt`.
   - If a running session recovered into `PHASES.PAUSED` without a user pause, `focusReducer` + `useFocusRuntime` persist a separate recovery freeze (`recoveryPause: { segmentIndex, frozenAtMs, closedGaps }`, stored per user/session in `focus_recovery_state_v1`) without fabricating `pauseEvents` or incrementing `pauseCount`. Repeated reloads while still paused lock at `frozenAtMs` so waiting time is never counted; resuming folds `[frozenAtMs, resumedAtMs]` into `closedGaps`.
   - *Limitation:* Because the backend `sessions` schema has no `recovery_paused_at` column, this repeated-reload recovery freeze applies across reloads on the same client browser storage; opening an unresumed recovered session on a separate device/cleared storage falls back to persisted DB timestamps.
3. **Running Active Segment (valid `startedAt <= nowMs`, all pauses closed):**
   $$\text{elapsed} = \min\left(\text{totalDuration},\; \max\left(\text{storedDuration},\; \left\lfloor \frac{\text{nowMs} - \text{startedAtMs} - \text{mergedClosedPauseMs}}{1000} \right\rfloor\right)\right)$$
   Closed pause intervals inside `[startedAtMs, nowMs]` are sorted and merged before subtraction so multiple pause/resume cycles or overlapping records never double-count time.
4. **Invalid or Missing Timestamps:** Missing, non-finite, future-skewed (`startedAt > nowMs`), or malformed pause timestamps fall back safely to clamped `storedDuration` without throwing or producing `NaN`.

---

## 3. Serialized Persistence Queue
- All write requests to `/api/session/:id` are managed by `PersistenceQueue.js`.
- If a temporary network glitch occurs, writes are queued and retried up to 3 times with exponential backoff.
- On browser `visibilitychange` (e.g., hiding or closing a tab), `queue.flush()` forces an immediate drain of pending writes before unload.

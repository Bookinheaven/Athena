# Known Issues

This document records confirmed technical limitations and remaining schema/behavioral gaps verified in the current PostgreSQL + Express + React codebase (`dev` branch).

---

## 1. Remaining Schema Gaps in Task Model (`backend/db/schema/tasks.js`)

- **No Estimate Field:** `tasks` has no `estimated_minutes` column (`schedule_blocks` stores `duration_minutes` and `routine_steps` stores `estimated_minutes`, while unscheduled backlog tasks do not carry time estimates).
- **No Dedicated Completion Timestamp on `tasks`:** `tasks` stores `created_at` and `updated_at` without a `completed_at` column (`task_occurrences.completed_at` and `routine_occurrences.completed_at` do track occurrence-level completion timestamps).
- **No Cached Focus Counter on `tasks`:** Aggregate focus seconds per task are computed dynamically by joining `sessions` and `session_tasks` rather than cached on `tasks`.

---

## 2. Previously Documented Issues Now Resolved

- **`daily_stats.tasks_completed`:** Now actively populated by `streakService.js` and `dailyStatsRepository.js`.
- **Adaptive Daily Target Engine:** Replaced the unwired legacy `adaptiveTarget.js` prototype with `targetEngine.js`, `shadowTargetEngine.js`, and PostgreSQL `adaptive_recommendations` / `adaptive_shadow_recommendations` tables (`0005_adaptive_recommendation_telemetry.sql`).
- **Today Timezone & Focus-Segment Accuracy:** Today filtering and `GET /api/session/today` + `GET /api/session/insights` now use canonical user-timezone `productDate` (`YYYY-MM-DD`) utilities (`backend/utils/dateUtils.js`) and count only `type === "focus"` segments toward focus blocks.

---

## 3. Remaining Verification & Operational Caveats

- **Pre-Review Active Session Continuity vs. OS Sleep:** `WallClockTimer` tracks wall-clock time accurately across tab throttling, while long offline disconnects rely on manual checkpoint / pause reconciliation on reconnect.
- **Deferred ML / LLM Prototypes:** Experimental Python Q-learning (`ai_service/`) and local LLM planning (`backend/services/ai/*`) work exists only on unmerged branches (`origin/feature/ai`, `research/ai-model-v2`) and is outside production `dev`.

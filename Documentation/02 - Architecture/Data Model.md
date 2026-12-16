# Data Model

The platform uses **PostgreSQL 17** managed via **Drizzle ORM** (`backend/db/schema/*.js`) and versioned SQL migrations (`backend/db/migrations/0000`–`0005`). All 20 relational tables use UUID primary keys, strict foreign key cascades, and explicit `user_id` ownership scoping.

---

## Core Entity Relationships

```mermaid
erDiagram
    USERS ||--o{ AUTH_SESSIONS : "has devices"
    USERS ||--o{ GOALS : "owns"
    USERS ||--o{ TASKS : "owns"
    USERS ||--o{ ROUTINES : "defines"
    USERS ||--o{ SESSIONS : "executes"
    USERS ||--o{ DAILY_STATS : "accumulates"
    USERS ||--|| STREAKS : "maintains"
    USERS ||--o{ ADAPTIVE_RECOMMENDATIONS : "receives"
    USERS ||--o{ ADAPTIVE_SHADOW_RECOMMENDATIONS : "logs shadow"

    GOALS ||--o{ TASKS : "groups"
    GOALS ||--o{ ROUTINES : "groups"
    GOALS ||--o{ NOTES : "links"

    TASKS ||--o{ TASK_OCCURRENCES : "daily plans"
    TASKS ||--o{ SCHEDULE_BLOCKS : "scheduled in"
    TASKS ||--o{ SESSION_TASKS : "executed in"
    TASKS ||--o{ NOTES : "links"

    ROUTINES ||--o{ ROUTINE_STEPS : "contains"
    ROUTINES ||--o{ ROUTINE_OCCURRENCES : "daily instances"
    ROUTINE_OCCURRENCES ||--o{ ROUTINE_STEP_OCCURRENCES : "tracks steps"
    ROUTINE_OCCURRENCES ||--o| SCHEDULE_BLOCKS : "scheduled in"

    SESSIONS ||--o{ SESSION_TASKS : "links snapshots"
    SESSIONS ||--o{ SESSION_SEGMENTS : "focus & break blocks"
    SESSIONS ||--o{ SESSION_PAUSE_EVENTS : "pause telemetry"
    SESSIONS ||--o| SESSION_FEEDBACK : "review"
```

---

## Schema Catalogue (20 Tables)

### 1. Identity & Device Sessions
- **`users` (`users.js`)**: `id`, `username`, `username_lower`, `email`, `password_hash`, `account_type` (`user`/`admin`), `full_name`, `is_email_verified`, `is_active`, `auth_version`, `last_login_at`, `theme`, `timezone` (IANA string), and Pomodoro defaults (`break_duration_seconds`, `auto_start_breaks`, `breaks_number`, `sound_enabled`, `skip_breaks`, `confirm_reset`, `sound_on_transition`).
- **`auth_sessions` (`authSessions.js`)**: Durable device/session registry (`user_id`, `device_group_id`, `client_type` [`web` | `electron`], `device_label`, `remember_me`, `idle_ttl_seconds`, `last_active_at`, `expires_at`, `revoked_at`, `revoke_reason`). Active tokens live in Redis; this table never stores raw tokens or token hashes.

### 2. Goals, Tasks, Occurrences & Notes
- **`goals` (`goals.js`)**: `id`, `user_id`, `title`, `description`, `status` (`goal_status`), `progress` (`0–100` check), `color`, `start_date`, `due_date`.
- **`tasks` (`tasks.js`)**: `id`, `user_id`, `goal_id`, `title`, `description`, `status` (`task_status`), `priority` (`task_priority`), `order_index`, `due_date`, `planned_product_date`, `tags`.
- **`task_occurrences` (`taskOccurrences.js`)**: Per-day execution commitment (`user_id`, `task_id`, `product_date`, `outcome` [`occurrence_outcome`], `rescheduled_to_date`, `completed_at`, `notes`, `snapshot_title`, `snapshot_priority`), unique on `(user_id, task_id, product_date)`.
- **`notes` (`notes.js`)**: `id`, `user_id`, `goal_id`, `task_id`, `title`, `content`, `is_pinned`, `tags`.

### 3. Recurring Routines (`routines*`)
- **`routines` (`routines.js`)**: `id`, `user_id`, `goal_id`, `title`, `description`, `status` (`routine_status`), `recurrence_type` (`routine_recurrence_type`), `recurrence_days`, `start_product_date`, `estimated_minutes`, `target_time`.
- **`routine_steps` (`routineSteps.js`)**: Ordered template steps (`routine_id`, `title`, `sort_order`, `estimated_minutes`).
- **`routine_occurrences` (`routineOccurrences.js`)**: Daily materialized routine instance (`user_id`, `routine_id`, `product_date`, `status` [`routine_occurrence_status`], `completed_at`, `total_steps`, `completed_steps`, `snapshot_title`, `snapshot_goal_id`), unique on `(user_id, routine_id, product_date)`.
- **`routine_step_occurrences` (`routineStepOccurrences.js`)**: Step progress rows (`occurrence_id`, `step_id`, `title`, `sort_order`, `status`, `completed_at`), unique on `(occurrence_id, sort_order)`.

### 4. Schedule Blocks
- **`schedule_blocks` (`scheduleBlocks.js`)**: Time-blocked calendar slots (`user_id`, `task_id`, `routine_occurrence_id`, `product_date`, `start_time`, `end_time`, `duration_minutes`, `status` [`schedule_block_status`], `session_id`). Enforces check constraints for valid time order, duration minimum, and single target (`task_id` XOR `routine_occurrence_id` or standalone).

### 5. Focus Sessions & Telemetry (`sessions*`)
- **`sessions` (`sessions.js`)**: Core Pomodoro/execution entity (`client_session_id`, `user_id`, `schedule_block_id`, `routine_occurrence_id`, `routine_step_occurrence_id`, `title`, `session_type` [`session_type`], `status` [`session_status`: `active`/`completed`/`abandoned`], `completion_type` [`session_completion_type`], `session_task_outcome`, `started_at`, `ended_at`, `checkpoint_revision`, `planned_duration_seconds`, `duration_seconds`, `total_focus_minutes`, `total_break_minutes`, `pause_count`, `total_pause_duration_seconds`, `focus_segments_completed`, `break_segments_completed`, `interruptions`, plus schedule snapshot columns). Enforces unique `(user_id, client_session_id)` and partial unique index `uq_sessions_one_active_per_user`.
- **`session_tasks` (`sessionTasks.js`)**: Ordered task links (`session_id`, `task_id`, `sort_order`, `snapshot_title`, `snapshot_priority`).
- **`session_segments` (`sessionSegments.js`)**: Individual focus/break segments (`session_id`, `segment_index`, `type` [`segment_type`: `focus` | `break`], `duration_seconds`, `total_duration_seconds`, `started_at`, `completed_at`).
- **`session_pause_events` (`sessionPauseEvents.js`)**: Pause records (`session_id`, `client_pause_id`, `start_time`, `end_time`, `duration_seconds`, `reason`).
- **`session_feedback` (`sessionFeedback.js`)**: Reflection data (`session_id`, `mood_rating` `1–5`, `focus_rating` `1–5`, `distractions_notes`, `submitted_at`).

### 6. Streaks, Daily Summaries & Adaptive Telemetry
- **`daily_stats` (`dailyStats.js`)**: Materialized daily summary (`user_id`, `product_date`, `focus_minutes`, `session_count`, `total_planned`, `effective_planned`, `tasks_completed`, `tasks_partially_completed`, `tasks_rescheduled`, `tasks_missed`, `tasks_cancelled`, `daily_target_minutes`, `completion_rate`, `state` [`daily_state`], `result_type` [`daily_result_type`], `streak_count`, `used_freeze`), unique on `(user_id, product_date)`.
- **`streaks` (`streaks.js`)**: Per-user habit state (`user_id`, `current_streak`, `longest_streak`, `last_active_date`, `freeze_balance`, `total_freezes_used`, `max_freeze_balance`, `daily_target_minutes`, `min_target_minutes`, `max_target_minutes`, `adaptive_target_enabled`, `last_target_reason`, `last_processed_date`, `last_counted_date`).
- **`adaptive_recommendations` (`adaptiveRecommendations.js`)**: Lifecycle log for production target suggestions (`user_id`, `product_date`, `algorithm_key`, `algorithm_version`, `status` [`generated` | `presented` | `accepted` | `dismissed` | `reverted` | `expired` | `auto_applied`], `direction`, `reason_code`, `previous_target_minutes`, `proposed_target_minutes`, `applied_target_minutes`, `confidence`, `context_snapshot` JSONB, `presentation_count`, `presented_at`, `decision_at`, `decision_source`, `expires_at`).
- **`adaptive_shadow_recommendations` (`adaptiveRecommendations.js`)**: Zero-UI shadow candidate log (`baseline_recommendation_id`, `user_id`, `product_date`, `algorithm_key`, `algorithm_version`, `action_code`, `direction`, `previous_target_minutes`, `proposed_target_minutes`, `reason_code`, `was_eligible`, `context_snapshot` JSONB), unique on `(user_id, product_date, algorithm_key, algorithm_version)` for database-backed idempotency across concurrent requests.

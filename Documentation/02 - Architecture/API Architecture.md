# API Architecture

All backend endpoints are exposed under `/api` via Express 5.1 (`backend/app.js`). A `GET /health` check is available at root level.

---

## Authentication & Request Conventions

- **Web Authentication:** Host-only `HttpOnly; SameSite=Lax` opaque session cookie (`__Host-app_sid` in production, `app_sid` in development) plus group cookie (`__Host-app_ag` / `app_ag`).
- **Desktop Authentication:** `Authorization: Bearer <opaqueToken>` issued by `POST /api/auth/desktop/login`.
- **CSRF Protection:** Cookie-authenticated mutating requests (`POST`, `PUT`, `PATCH`, `DELETE`) require Fetch Metadata + `Origin` allowlist checks and the session-bound `X-CSRF-Token` header returned on login / `/api/auth/me`.
- **User Identity & Timezone Scoping:** Authenticated routes use `appSessionAuth`, reading `req.user.id` and `req.timezone` (`users.timezone`, defaulting to `"UTC"`) without trusting client-supplied `userId`.

---

## Standardized Response Format

**Success:**
```json
{
  "success": true,
  "message": "Optional human-readable summary",
  "data": {}
}
```
*(Some domain controllers return flat domain keys alongside `success: true`, e.g., `{ success: true, session }`, `{ success: true, streak }`, or `{ success: true, tasks }`.)*

**Error:**
```json
{
  "success": false,
  "code": "OPTIONAL_ERROR_CODE",
  "message": "Descriptive error reason"
}
```

---

## Endpoint Catalogue

### Authentication & Sessions (`/api/auth`)

| Method | Path | Protection | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/api/auth/register` | Public + RL | Create unverified user and email 6-digit OTP |
| `POST` | `/api/auth/verify-email` | Public + RL | Atomically consume Redis OTP and verify email |
| `POST` | `/api/auth/resend-code` | Public + RL | Re-issue verification OTP (60s cooldown) |
| `POST` | `/api/auth/request-password-reset` | Public + RL | Issue password reset OTP |
| `POST` | `/api/auth/reset-password` | Public + RL | Reset password & revoke active sessions |
| `POST` | `/api/auth/login` | Public + RL | Web cookie login (sets opaque session + group cookies) |
| `POST` | `/api/auth/desktop/login` | Non-browser + RL | Electron Bearer login |
| `GET` | `/api/auth/me` | Auth | Resolve current user, active session & CSRF token |
| `POST` | `/api/auth/logout` | Auth + CSRF | Revoke current session |
| `POST` | `/api/auth/logout-all` | Auth + CSRF | Revoke all user sessions (`auth_version++`) |
| `POST` | `/api/auth/change-password` | Auth + CSRF | Verify old password, update hash & rotate sessions |
| `GET` | `/api/auth/sessions` | Auth | List active/recent device sessions |
| `DELETE` | `/api/auth/sessions/:sessionId` | Auth + CSRF | Revoke a specific device session |
| `GET` | `/api/auth/accounts` | Group Cookie | List accounts linked in browser session group |
| `POST` | `/api/auth/switch-account` | Group CSRF + RL | Switch active account inside browser session group |
| `POST` | `/api/auth/accounts/:userId/remove` | Group CSRF | Unlink account from browser session group |

---

### Focus Sessions (`/api/session`)

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `POST` | `/api/session/` | Start a session (idempotent via `clientSessionId`, enforces single active session) |
| `PATCH` | `/api/session/:id` | Update active/completed/abandoned session state & segments |
| `PATCH` | `/api/session/:id/progress` | Monotonic checkpoint update (`checkpointRevision`) |
| `POST` | `/api/session/:id/feedback` | Submit post-session mood, focus rating & distraction notes |
| `POST` | `/api/session/:id/task-outcome` | Mark linked task outcome after review |
| `GET` | `/api/session/active` | Retrieve recoverable active session (`404`/null when none) |
| `GET` | `/api/session/history` | Day-scoped session history |
| `GET` | `/api/session/today` | Timezone-aware today session totals & focus-block count |
| `GET` | `/api/session/all` | Paginated/all sessions |
| `GET` | `/api/session/insights` | Timezone-aware productivity score, weekday distribution & insights |

---

### Streaks & Adaptive Intelligence (`/api/streak`)

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/streak/summary` | Write-free streak summary, `daily_stats`, `adaptiveTarget` & shadow eligibility flags |
| `GET` | `/api/streak/monthly` | Month calendar `daily_stats` evaluation (`product_date`) |
| `GET` | `/api/streak/adaptive-target` | Evaluate adaptive target decision & idempotent shadow evaluation |
| `POST` | `/api/streak/adaptive-target` | Persist generated recommendation and/or shadow observations |
| `GET` | `/api/streak/adaptive-target/history` | Recommendation & decision audit history |
| `POST` | `/api/streak/adaptive-target/decision` | Record `accepted`, `dismissed`, `reverted`, or `auto_applied` decision |
| `POST` | `/api/streak/adaptive-target/accept` | Accept pending target recommendation |
| `POST` | `/api/streak/adaptive-target/dismiss` | Dismiss recommendation (starts cooldown backoff) |
| `POST` | `/api/streak/target-settings` | Update manual daily target & adaptive opt-in preference |
| `PUT` | `/api/streak/target-settings` | Update manual daily target & adaptive opt-in preference |
| `GET` | `/api/streak/:type` | Query streak sub-details |

---

### Tasks, Occurrences, Routines, Schedule, Goals, Notes, Planner & User

| Prefix | Implemented Endpoints |
| :--- | :--- |
| `/api/tasks`, `/api/task` | `GET /`, `POST /`, `PATCH /reorder`, `GET /:id/friction`, `PATCH /:id`, `DELETE /:id` |
| `/api/task-occurrences` | `GET /`, `POST /`, `POST /rollover`, `PATCH /:id/outcome`, `POST /:id/reschedule` |
| `/api/routines` | `GET /occurrences/today`, `GET /occurrences`, `PUT`/`PATCH /occurrences/:occurrenceId/steps/:stepId`, `PUT`/`POST /occurrences/:occurrenceId/skip` & `unskip`, `GET`/`POST /`, `GET`/`PUT`/`PATCH`/`DELETE /:id`, `PUT`/`PATCH /:id/status` |
| `/api/schedule-block` | `GET /`, `GET /capacity` (14-day $C_{14}$ overload check), `POST /`, `GET /:id`, `PATCH /:id`, `DELETE /:id` |
| `/api/goals` | `GET /`, `POST /`, `GET /:id`, `PATCH /:id`, `DELETE /:id` |
| `/api/notes` | `GET /`, `POST /`, `PATCH /:id`, `DELETE /:id` |
| `/api/planner` | `GET /` (Unified planner workspace snapshot) |
| `/api/user` | `GET /profile`, `PATCH /profile`, `GET /settings(/:type)`, `PATCH /settings(/:type)`, `POST /settings(/:type)/reset` |
| `/api/general` | `GET /motivational` |
| `/api/admin` | `appAdminAuth`-protected `/users*`, `/userSessions`, and `/developer-data/*` audit/generator tools |

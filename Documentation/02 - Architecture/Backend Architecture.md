# Backend Architecture

The backend (`backend/`) runs Express 5.1 using a strict layered architecture backed by PostgreSQL 17 (Drizzle ORM) and Redis (`node-redis` locally / Upstash in production).

---

## Request Lifecycle & Layer Flow

```mermaid
sequenceDiagram
    participant Client
    participant MW as Middlewares (CORS / Cookie / SessionAuth / CSRF)
    participant Router as Express Router
    participant Ctrl as Controller
    participant Svc as Service Layer
    participant Repo as Repository Layer
    participant Store as PostgreSQL / Redis

    Client->>MW: HTTP Request (Cookie + X-CSRF-Token, or Bearer)
    MW->>MW: corsMiddleware, cookieParser, json
    MW->>Router: Route Match + Redis Rate Limiter
    Router->>MW: appSessionAuth / appAdminAuth + csrfProtection + express-validator
    MW->>Ctrl: req.user, req.authSession, req.timezone, req.body
    Ctrl->>Svc: Delegate business logic & transaction orchestration
    Svc->>Repo: Domain queries & BEGIN/COMMIT pg pool tx
    Repo->>Store: Drizzle ORM / SQL / Redis session or OTP commands
    Store-->>Ctrl: Hydrated Domain Objects
    Ctrl-->>Client: Standardized JSON Response
```

---

## Folder & Layer Responsibilities

### 1. Entrypoints & Configuration
- `app.js`: Exports the configured Express app (CORS, `cookieParser`, `express.json`, Redis-backed limiters, `/health`, and 15 `/api/*` route mounts) — used directly by both `server.js` and Vercel serverless runtime.
- `server.js`: Verifies PostgreSQL connectivity (`SELECT 1`), starts `http.createServer(app)`, and handles graceful `SIGINT`/`SIGTERM` shutdown of PostgreSQL and Redis pools.
- `config/`: `env.js` (Zod validation for DB, Redis, HMAC secrets, CORS, Brevo), `branding.js`, `sessionCookies.js`, `sessionPolicy.js`.

### 2. `middlewares/`
- `sessionAuthMiddleware.js`: Exports `appSessionAuth`, `appAdminAuth`, `requireDesktopNonBrowserLogin`, and `createSessionAuthMiddleware()`. Verifies opaque session tokens from `__Host-app_sid`/`app_sid` cookies or `Authorization: Bearer` headers against Redis + PostgreSQL `auth_sessions`, throttles sliding renewal, checks `auth_version`, and populates `req.user` (`req.user.id`, `req.user.timezone`, `req.user.role`), `req.authSession`, and `req.timezone`.
- `csrfMiddleware.js`: Exports `csrfProtection` and `groupCsrfProtection` verifying Fetch Metadata (`Sec-Fetch-Site`), allowed `Origin`/`Referer`, and constant-time session-bound `X-CSRF-Token` headers for cookie-authenticated mutations.
- `validation.js`: `express-validator` schemas (`registerValidation`, `loginValidation`, `passwordResetValidation`, `changePasswordValidation`, `profileUpdateValidation`, `adminCreateUserValidation`).

### 3. `routes/` & `controllers/`
- Mounted in `app.js`: `/api/auth`, `/api/admin`, `/api/user`, `/api/tasks`, `/api/task`, `/api/task-occurrences`, `/api/routines`, `/api/schedule-block`, `/api/session`, `/api/goals`, `/api/notes`, `/api/streak`, `/api/general`, `/api/planner`.
- Controllers extract HTTP params, user identity (`req.user.id`), and canonical user timezone (`req.timezone`), invoke services, and serialize standard JSON responses.

### 4. `services/`
- `authService.js` & `sessionAuthService.js`: Registration, OTP email flows (Redis `otpStore.js`), opaque session creation/renewal/revocation (`webLogin`, `desktopLogin`, `switchAccount`, `logoutAll`), password change/reset revocation.
- `sessionService.js`: Focus session lifecycle (`start`, `update`, `checkpointProgress`, `feedback`, `taskOutcome`), active session lookup, history queries, timezone-aware today insights (`getTodaysInsights`), and analytics (`getInsights`).
- `streakService.js`: Incremental `daily_stats` and `streaks` evaluation, freeze deduction, monthly calendar aggregation, adaptive target recommendation lifecycle, and decoupled shadow candidate evaluation.
- `taskService.js`, `taskOccurrenceService.js`, `routineService.js`, `scheduleService.js`, `plannerService.js`, `goalService.js`, `notesService.js`, `userService.js`, `developerDataService.js`, `emailService.js`.

### 5. Deterministic Intelligence (`utils/`)
- `dateUtils.js`: Canonical timezone-aware `productDate` (`YYYY-MM-DD`) and local day boundary helpers.
- `targetEngine.js`: 7-day rolling adaptive target engine (`TARGET_WINDOW_DAYS = 7`, `MIN_ACTIVE_DAYS_REQUIRED = 5`, `±5m` step).
- `shadowTargetEngine.js`: Shadow candidate evaluation (`rule_v3_target_only`, `prod_v1_cooldown_backoff`) persisted independently of production recommendations.
- `capacityEngine.js`: 14-day rolling median focus capacity ($C_{14}$) and overload detection (`> 1.30`).
- `taskFrictionEngine.js`: Repeated deferral friction detector (`>= 3` reschedules and `< 10m` focus).
- `generateInsights.js`: Timezone-aware session insights & productivity score aggregation.

### 6. `repositories/` & `infrastructure/redis/`
- 13 Drizzle repositories under `backend/repositories/` enforcing strict `user_id` ownership scoping and atomic PostgreSQL transactions (`getPgPool().connect()` + `pg_advisory_xact_lock` where needed, e.g., single active focus session invariant).
- `infrastructure/redis/`: `redisClient.js`, `sessionStore.js`, `otpStore.js`, `rateLimiter.js`.

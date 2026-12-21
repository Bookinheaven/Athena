# Security

Athena enforces security controls across authentication, CSRF defense, multi-account isolation, distributed rate limiting, input validation, and PostgreSQL ownership constraints.

---

## 1. Authentication & Session Protection
- **Opaque Redis-Backed Sessions:** Raw random session tokens are delivered via `HttpOnly`, `SameSite=Lax`, host-only cookies (`__Host-app_sid` in production, `app_sid` in dev) for web clients, or via `Authorization: Bearer` tokens for Electron desktop clients. Only HMAC-SHA256 digests (`SESSION_HMAC_SECRET`) are stored in Redis; PostgreSQL `auth_sessions` tracks active devices and supports selective revocation (`DELETE /api/auth/sessions/:sessionId`).
- **Desktop Origin Guard:** `/api/auth/desktop` rejects requests carrying browser origin headers (`Origin`, `Referer`, `Cookie`, `Sec-Fetch-*`) prior to CORS.
- **CSRF Defense (`backend/middlewares/csrfMiddleware.js`):** All unsafe cookie-authenticated requests must pass `Sec-Fetch-Site` checks, strict `ALLOWED_ORIGINS` validation, and constant-time HMAC-derived `X-CSRF-Token` verification. Group account-switch endpoints enforce `groupCsrfProtection`.
- **Account Context Guard (`x-account-id`):** Requests supplying a mismatched `x-account-id` header return `409 ACCOUNT_CONTEXT_MISMATCH`, preventing cross-account tab confusion.
- **Password & OTP Hashing:** Passwords are salted and hashed with `bcryptjs`. 6-digit email verification and reset OTPs use keyed HMAC-SHA256 (`OTP_HMAC_SECRET`), 10-minute Redis TTLs, 5-attempt caps, and atomic Lua consumption.
- **Server-Side Revocation:** Logout, password change/reset, and admin deactivation revoke sessions immediately and increment `users.auth_version`.

---

## 2. Input Validation & Mass-Assignment Prevention
- Request payloads are validated using Zod v4 (environment config, workspace layouts) and `express-validator` chains (auth, task breakdowns, advisories, streak settings), paired with strict service-layer field allowlists.
- Workspace layouts (`user_workspace_layouts`) enforce strict schema validation, prototype-pollution key rejection (`__proto__`, `constructor`, `prototype`), byte-size limits (`64 KB` / `413`), and optimistic revision concurrency (`409 WORKSPACE_REVISION_CONFLICT`).
- Privileged columns (`id`, `email`, `account_type`, `is_email_verified`, `auth_version`) cannot be mutated through general profile endpoints.

---

## 3. Multi-Tenant Data Ownership & Database Integrity
- Protected routes run `appSessionAuth`, deriving `req.user.id` and `req.timezone` strictly from the verified session. Admin routes additionally require `appAdminAuth`.
- Repositories enforce explicit `(userId, entityId)` scoping (`taskOccurrenceRepository.findByTaskId(userId, taskId)`, `routineOccurrenceRepository.findById(userId, occurrenceId)`, `notesRepository.{findById,update,delete}` never fall back to unscoped queries).
- Session start explicitly verifies `scheduleBlock.userId === userId` before checking block status so unowned block states cannot be probed.
- **Composite Foreign Keys (`(id, user_id)`):** Enforced directly in PostgreSQL on task hierarchies (`fk_tasks_parent_owner`), breakdown idempotency (`fk_task_breakdown_parent_owner`), behavioral advisories (`fk_behavioral_adv_task_owner`), and notes (`fk_notes_goal_owner`, `fk_notes_task_owner` with column-level `ON DELETE SET NULL (goal_id|task_id)` preserving `notes.user_id`).

---

## 4. Distributed Rate Limiting (`backend/infrastructure/redis/rateLimiter.js`)
Configured with Redis Lua sliding windows locally (`node-redis`) and `@upstash/ratelimit` in serverless production:
- **Fail-Closed Auth & Heavy Endpoints:** Registration, login, verification, OTP resend, password reset, session starts/history/insights, and expensive admin queries return `503` if Redis is unavailable and `429` on excess traffic.
- **General API Traffic:** Sliding-window `apiLimiter` and fixed-window `heavyLimiter` protect routine reads and writes.

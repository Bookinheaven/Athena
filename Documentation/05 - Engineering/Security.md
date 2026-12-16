# Security

The platform enforces security controls across authentication, CSRF defense, rate limiting, input validation, and multi-tenant data isolation.

---

## 1. Authentication & Session Protection
- **Opaque Redis-Backed Sessions:** Raw random session tokens are delivered via `HttpOnly`, `SameSite=Lax`, host-only cookies (`__Host-app_sid` in production, `app_sid` in dev) for web clients, or via `Authorization: Bearer` tokens for native Electron desktop clients. Only HMAC-SHA256 digests (`SESSION_HMAC_SECRET`) are stored in Redis; PostgreSQL `auth_sessions` records session metadata for auditing and selective device revocation (`DELETE /api/auth/sessions/:sessionId`).
- **CSRF Defense (`backend/middlewares/csrfMiddleware.js`):** All unsafe cookie-authenticated requests must pass `Sec-Fetch-Site` checks, strict `ALLOWED_ORIGINS` origin validation, and constant-time comparison of the session-bound `X-CSRF-Token` header.
- **Password & OTP Hashing:** Passwords are salted and hashed with `bcryptjs` (`users` table). 6-digit email verification and password reset OTPs are keyed HMAC-SHA256 hashed (`OTP_HMAC_SECRET`), stored with 10-minute TTLs in Redis (`otpStore.js`), capped at 5 attempts, and consumed atomically via Lua.
- **Server-Side Revocation:** Logout, password change, password reset, and admin user deactivation revoke active sessions immediately and increment `users.auth_version`.

---

## 2. Input Validation & Mass-Assignment Prevention
- Auth and profile payloads pass through `express-validator` chains (`backend/middlewares/validation.js`) and strict controller/service field allowlists.
- Privileged columns (`id`, `email`, `role`/`account_type`, `is_email_verified`, `auth_version`) cannot be mutated via general profile endpoints.

---

## 3. Multi-Tenant & Role Authorization Enforcements
- Protected routes run `appSessionAuth` (`backend/middlewares/sessionAuthMiddleware.js`), populating `req.user` and `req.timezone`.
- Administrative endpoints under `/api/admin` additionally require `appAdminAuth` (`account_type === "admin"`).
- All 13 Drizzle repositories scope queries and transactions strictly by `user_id = req.user.id`.

---

## 4. Distributed Rate Limiting (`backend/infrastructure/redis/rateLimiter.js`)
Configured with Redis Lua sliding windows locally (`node-redis`) and `@upstash/ratelimit` in serverless production (`backend/app.js`):
- **Pre-Auth & OTP Endpoints:** Dedicated per-IP/email limiters on registration, login, email verification, OTP resend, and password reset routes.
- **General & Expensive Routes:** Sliding-window limiters across `/api/*` endpoints (`sessionExpensiveLimiter`, `heavyLimiter`, `adminExpensiveLimiter`, and account-switch limiters) returning `429` with standard headers on excess traffic.

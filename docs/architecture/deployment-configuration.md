# Deployment Configuration — Local vs. Vercel, Neon & Upstash

This document defines the runtime, PostgreSQL, Redis, OTP, rate-limiting, and Vercel project configuration for the platform across local development (Docker Compose + Node.js) and target production hosting (Vercel + Neon + Upstash + Brevo).

---

## 1. Local Development vs. Vercel Serverless Runtime

| Concern | Local Development (`backend/server.js`) | Vercel Serverless (`backend/app.js`) |
| :--- | :--- | :--- |
| **Entrypoint** | `node server.js` / `nodemon server.js` (`npm run dev`) | `backend/app.js` via Vercel zero-config Express detection (`export default app`) |
| **HTTP Server** | `http.createServer(app)` + `server.listen(PORT)` + graceful `SIGINT`/`SIGTERM` shutdown | Managed by Vercel Fluid Compute per request; no `listen()` call in `app.js` |
| **Real-Time / HTTP Transport** | Plain `http.createServer(app)` (no WebSocket / Socket.IO server) | Managed by Vercel Fluid Compute per request |
| **PostgreSQL Pool (`backend/db/index.js`)** | `max: 10`, `idleTimeoutMillis: 30000`, `connectionTimeoutMillis: 10000` | `max: 2`, `idleTimeoutMillis: 5000`, `connectionTimeoutMillis: 10000` + `attachDatabasePool(pool)` |
| **Redis Transport (`backend/infrastructure/redis/redisClient.js`)** | `node-redis` TCP client connected to `REDIS_URL` (`redis://127.0.0.1:6379`) | `@upstash/redis` stateless HTTPS REST client (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`) |
| **CORS Origins** | `ALLOWED_ORIGINS` + `CLIENT_URL` + `http://localhost:5173`, `http://localhost:3000` | Strictly `ALLOWED_ORIGINS` / `CLIENT_URL` (`localhost` NOT added automatically in `NODE_ENV=production`) |
| **Proxy Trust** | `app.set("trust proxy", 1)` | `app.set("trust proxy", 1)` (trusts Vercel's single edge hop for `req.ip` & rate limiters) |
| **Env Validation (`backend/config/env.js`)** | Defaults local `DATABASE_URL`, `REDIS_URL`, `CLIENT_URL`, `SESSION_RENEWAL_INTERVAL_SECONDS=900`, and independent ephemeral 32-byte `base64url` dev secrets (`OTP_HMAC_SECRET`, `SESSION_HMAC_SECRET`) when omitted | Strictly requires `DATABASE_URL`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, distinct 32-byte `base64url` `OTP_HMAC_SECRET` & `SESSION_HMAC_SECRET` (43 chars each), `ALLOWED_ORIGINS`/`CLIENT_URL`, and optional `SESSION_RENEWAL_INTERVAL_SECONDS` (default `900`) |

---

## 2. Vercel Project Settings (Two Projects, Single Repository)

Do **not** hardcode production deployment URLs in source files; supply them via Vercel project environment variables.

### Project A: Backend (`Root Directory: backend`)
- **Framework Preset:** Express / Other (zero-config Express automatically detects `backend/app.js`, which takes precedence over `backend/server.js`, and reads `express` from `backend/package.json`).
- **Build Command:** None required.
- **Install Command:** `npm install`
- **Required Environment Variables (Production & Preview):**
  - `NODE_ENV=production`
  - `DATABASE_URL=<neon-pooled-connection-string>` (must include `-pooler` and `?sslmode=require`)
  - `OTP_HMAC_SECRET=<32-byte-base64url-secret-43-chars>` *(generate with `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`)*
  - `SESSION_HMAC_SECRET=<distinct-32-byte-base64url-secret-43-chars>` *(must differ from `OTP_HMAC_SECRET`)*
  - `SESSION_RENEWAL_INTERVAL_SECONDS=900` *(optional; 15-minute throttled sliding TTL & `last_active_at` update interval)*
  - `UPSTASH_REDIS_REST_URL=<upstash-rest-https-url>`
  - `UPSTASH_REDIS_REST_TOKEN=<upstash-rest-token>`
  - `REDIS_KEY_PREFIX=core` *(configurable neutral namespace; independent of `APP_NAME`)*
  - `ALLOWED_ORIGINS=<comma-separated-exact-frontend-https-origins>` *(no `*`)*
  - `CLIENT_URL=<primary-frontend-https-origin>` *(optional if `ALLOWED_ORIGINS` is set)*
  - `BREVO_API_KEY=<brevo-api-key>`
  - `BREVO_SENDER_EMAIL=<verified-sender-email>`
  - *(Optional)* `APP_NAME`, `COMPANY_NAME`, `API_NINJAS`
  - **Do NOT set `DIRECT_URL` in the Vercel runtime environment unless explicitly needed—runtime queries must use `DATABASE_URL` (`-pooler`).**

### Project B: Frontend (`Root Directory: frontend`)
- **Framework Preset:** Vite (`frontend/vite.config.js` configures local dev `/api` proxy -> `VITE_DEV_API_PROXY || http://localhost:5000` for same-origin local cookie testing)
- **Build Command:** `npm run build`
- **Output Directory:** `dist`
- **SPA Routing:** Configured via `frontend/vercel.json` (`/(.*) -> /index.html`).
- **Required Environment Variables:**
  - `VITE_API_URL=<backend-https-base-url>/api` *(will become relative `/api` once production same-origin routing is enabled)*
  - **Production Same-Origin Prerequisite:** Production cookie authentication (`__Host-app_sid` and `__Host-app_ag` with `HttpOnly; Secure; SameSite=Lax; Path=/`) requires same-origin `/api/*` routing (Vercel Services Beta spike or Edge Middleware proxy without hardcoded URLs) before web production deployment. Opaque sessions (`/api/auth/login`, `/api/auth/desktop/login`, `/api/auth/me`, `/api/auth/accounts`, `/api/auth/switch-account`) are the sole authentication mechanism across backend, web SPA, and Electron.

---

## 3. Neon PostgreSQL: Runtime vs. Migration Connections

1. **Runtime (`DATABASE_URL`):**
   - Point `DATABASE_URL` to Neon's **PgBouncer pooled endpoint** (`ep-...-pooler.<region>.aws.neon.tech/...?sslmode=require`).
   - `backend/db/index.js` retains `pg` (`node-postgres`) + `drizzle-orm/node-postgres` with `types.setTypeParser(1082, (val) => val)` and registers the pool with `@vercel/functions` `attachDatabasePool(pool)`.
   - All 11 `getPgPool().connect()` multi-statement `BEGIN`/`COMMIT` repository transactions remain intact, and `sessionRepository.create()` uses `pg_advisory_xact_lock` + `uq_sessions_one_active_per_user`.
2. **Migrations (`DIRECT_URL`):**
   - Both `backend/drizzle.config.js` and `backend/db/migrate.js` resolve `DIRECT_URL || DATABASE_URL`.
   - When running `npm run db:migrate`, `npm run db:push`, or `npm run db:check` against Neon from CI or a local workstation, provide `DIRECT_URL` pointing to Neon's **direct (non-pooler)** connection string (e.g. `DIRECT_URL=postgresql://... npm run db:migrate`).
   - Migrations currently in `backend/db/migrations/`: `0000`–`0005` (through `0005_adaptive_recommendation_telemetry.sql`). For an existing local database originally initialized with `drizzle-kit push` (without `drizzle.__drizzle_migrations`), baseline prior migrations before running `db:migrate` to preserve local data.
   - Migrations **never** run automatically on Express/serverless startup.

---

## 4. Redis Architecture, OTP Lifecycle & Rate Limiting

### Redis Infrastructure (`backend/infrastructure/redis/`)
- **`redisClient.js`:** Exposes a uniform vendor-agnostic domain adapter (`get`, `set`, `del`, `incr`, `expire`, `exists`, `ttl`, `sadd`, `srem`, `smembers`, `hset`, `hget`, `hdel`, `hgetall`, `ping`, `evalScript`, `close`) initialized at module scope outside request handlers.
  - **Production:** Strictly uses `@upstash/redis` REST (`automaticDeserialization: false` for raw command parity—normalizing `hgetall` flat arrays into `{}`/`{ k: "v" }`—plus dedicated client for `@upstash/ratelimit`, bounded to `retries: 1` / `100ms` backoff so outages fail cleanly inside Vercel timeouts). Never falls back to in-memory maps.
  - **Local Development (`docker-compose.yml`):** Uses `node-redis` connected to Compose `redis` (`redis:7-alpine`, bound strictly to `127.0.0.1:6379`, `--maxmemory 128mb`, `--maxmemory-policy noeviction`, `redis-cli ping` healthcheck, neutral Compose project naming `focus-platform` without hardcoded container names). Local PostgreSQL volume `focus_platform_postgres_data` holds the `app_dev` database.
  - **Namespace Isolation:** Keys are built via `buildRedisKey(parts, REDIS_KEY_PREFIX)` (default `"core"`), decoupled from product display branding.

### OTP Lifecycle (`backend/infrastructure/redis/otpStore.js` + `AuthService`)
- **Generation & Hashing:** Cryptographically random 6-digit OTP (`crypto.randomInt(100000, 1000000)`), hashed via keyed HMAC-SHA256 using a 32-byte `base64url` `OTP_HMAC_SECRET` (43 chars) bound to `${purpose}:${normalizedEmail}:${otp}`. Plain OTPs are never logged or stored.
- **Namespaces:** Separate keys for registration verification (`verify`) and password reset (`reset`), using SHA-256 hashed email key segments.
- **TTL & Limits:**
  - OTP expiry: **10 minutes** (`600s`)
  - Max failed attempts: **5** (tracked atomically via Redis `INCR` + `EXPIRE` capped to remaining `otpKey` TTL and guarded against missing TTL; 5th failure deletes the OTP immediately and returns `429`)
  - Resend / reset cooldown: **60 seconds** (`SET ... NX EX 60`, returning `429` `OTP_COOLDOWN`; applied uniformly in `requestPasswordReset` before user lookup to prevent account enumeration; rolled back if `otpKey` write fails)
- **Single-Use Atomic Consumption:** Verified and deleted in one atomic Redis Lua script (`CONSUME_OTP_LUA`), guaranteeing concurrent requests cannot consume the same OTP twice.
- **Brevo Delivery Failures:** If Brevo fails during `registerUser`, `resendCode`, or `requestPasswordReset`, the issued OTP/cooldown is revoked, newly created unverified registration rows are deleted, and `503` is returned (never falsely claiming email delivery succeeded).

### Distributed Rate Limiting (`backend/infrastructure/redis/rateLimiter.js`)
- **Production:** Uses `@upstash/ratelimit` with `analytics: false` to minimize Upstash free-tier command usage.
- **Local Development:** Uses the same limiter contract executed via an atomic 2-bucket Lua sliding-window script on `node-redis` against Docker Redis (with `PTTL < 0` expiry guard; bypassed only in `NODE_ENV=test` unless `enableInTest: true` is passed).
- **Limiter Policies & Identifiers:**

| Limiter | Scope / Routes | Limit / Window | Algorithm | Identifier | Redis Failure Policy |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `authLimiter` | `/api/auth` baseline | `100 / 15m` | Sliding Window | Trusted `req.ip` | **Fail-Closed (`503`)** |
| `loginLimiter` | `/api/auth/login`, `/switch-account` | `15 / 15m` | Sliding Window | `req.ip` + hashed email/username | **Fail-Closed (`503`)** |
| `registerLimiter` | `/api/auth/register` | `5 / 15m` | Sliding Window | Trusted `req.ip` | **Fail-Closed (`503`)** |
| `verifyEmailLimiter` | `/api/auth/verify-email` | `10 / 15m` | Sliding Window | `req.ip` + hashed email | **Fail-Closed (`503`)** |
| `otpResendLimiter` | `/api/auth/resend-code` | `5 / 15m` | Sliding Window | `req.ip` + hashed email | **Fail-Closed (`503`)** |
| `passwordResetRequestLimiter` | `/api/auth/request-password-reset` | `5 / 15m` | Sliding Window | `req.ip` + hashed email | **Fail-Closed (`503`)** |
| `passwordResetVerifyLimiter` | `/api/auth/reset-password` | `10 / 15m` | Sliding Window | `req.ip` + hashed email | **Fail-Closed (`503`)** |
| `adminExpensiveLimiter` | Heavy `/api/admin/*` routes | `30 / 15m` | Sliding Window | `req.user.id` (fallback `req.ip`) | **Fail-Closed (`503`)** |
| `apiLimiter` | General `/api/*` routes | `200 / 15m` | Sliding Window | `req.user.id` or `req.ip` | **Fail-Open** (opaque session auth still enforced) |
| `heavyLimiter` | Lightweight interactive `/api/session` (`PATCH /:id/progress`, `PATCH /:id`, `POST /:id/feedback`, `POST /:id/task-outcome`, `GET /active`) | `1000 / 15m` | Fixed Window | `req.user.id` (post-`auth`) | **Fail-Open** (opaque session auth still enforced) |
| `sessionExpensiveLimiter` | Transactional / bounded N+1 `/api/session` (`POST /`, `GET /history`, `GET /today`) | `60 / 15m` | Sliding Window | `req.user.id` (post-`auth`) | **Fail-Closed (`503`)** |
| `sessionHeavyReadLimiter` | Unbounded N+1 `/api/session` (`GET /all`, `GET /insights`) | `20 / 15m` | Sliding Window | `req.user.id` (post-`auth`) | **Fail-Closed (`503`)** |

### Free-Tier Upstash Considerations
- `analytics: false` avoids extra analytics Redis writes per request.
- `heavyLimiter` uses `fixedWindow` (fewer Redis operations per session checkpoint) while auth endpoints use `slidingWindow`.
- OTP verification executes in a single Lua `EVAL` call instead of separate `GET`/`INCR`/`DEL` round trips.
- For production Upstash databases that will also store Phase 4 opaque sessions, configure eviction carefully (prefer `noeviction` or ample headroom once sessions are stored so active sessions are not evicted prematurely).

---

## 5. Remaining Deployment Prerequisites

1. **Same-Origin Web API Proxy / Vercel Services Spike:** Must be verified and deployed before flipping browser traffic in production to `__Host-app_sid` / `__Host-app_ag` cookies.
2. **Electron Packaging Signing & Auto-Update:** `frontend/package.json` `build:desktop` configures `vite build --base=./ && electron-builder` with `HashRouter` for `file://` builds and main-process `safeStorage` async broker (`authBroker.cjs`); code signing and `electron-updater` release hosting remain to be configured for desktop distribution. Note `POST /api/auth/desktop/login` enforces native non-browser transport rules, not cryptographic binary attestation.
3. **Pending Production Migrations (`0003` & `0004`):** `0003_session_single_active_invariant.sql` and `0004_auth_sessions_and_user_auth_version.sql` are verified with `drizzle-kit check` and tested locally against Docker PostgreSQL; apply via `DIRECT_URL=... npm run db:migrate` during coordinated backend schema deployment.

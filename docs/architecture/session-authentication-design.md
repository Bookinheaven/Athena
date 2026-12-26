# Phase 4A / 4A.1 — Opaque Session Authentication Architecture & Security Specification

**Document Status:** Design Specification (Read-Only Design Phase — updated for **Phase 4A.1 Design Review Corrections**; zero application source, schema, dependency, or config files modified)  
**Target Stack:** Vercel (Services Beta / Same-Origin Proxy), Neon PostgreSQL, Upstash Redis REST, Brevo Email, Electron 43 Desktop, Docker Compose (local dev)  
**Baseline Documents:** [production-readiness-audit.md](./production-readiness-audit.md), [deployment-configuration.md](./deployment-configuration.md)

### Epistemic Classification Used Throughout This Document

Every technical claim below is tagged with one of four explicit classifications:
- **`[Verified Existing]`** — Directly observed in repository source files (`backend/`, `frontend/`, `frontend/node_modules/electron/electron.d.ts`) or official vendor documentation (`vercel.com/docs/services`).
- **`[Proposed Design]`** — Target Phase 4B+ architecture and security specification (incorporating Phase 4A.1 review corrections).
- **`[Assumption]`** — Environmental, hosting, or operational premise relied upon by the design.
- **`[Unresolved Question]`** — Decision requiring an explicit spike or sign-off before Phase 4B implementation.

---

## 1. Executive Summary & Phase 4A.1 Review Summary

the platform currently authenticates both its React web SPA and Electron 43 desktop client using stateless HMAC-signed JWTs (`jsonwebtoken`), returning raw JWTs in JSON responses and storing them in browser `localStorage` (`app_saved_accounts`, `app_token_<userId>`) alongside cross-site `SameSite=None` cookies in production. This exposes long-lived sessions to XSS theft, provides no server-side revocation on logout, password reset, password change, or admin deactivation, permits unauthenticated `POST /api/auth/switch-account`, and breaks packaged Electron (`file://`, `Origin: null`) cookie/CORS behavior.

### Summary of Valid Original Decisions vs. Phase 4A.1 Corrections

- **Valid Phase 4A Decisions Retained `[Proposed Design]`:**
  - **Option C Session Architecture:** Custom 256-bit CSPRNG HMAC-SHA256-hashed opaque session credentials (`sid_...`) backed by Redis (`Upstash REST` / `node-redis`) as the sole authentication authority and PostgreSQL (`auth_sessions` + `users.auth_version`) as the durable device registry and epoch backstop.
  - **Model 2 Multi-Account Isolation:** Each authenticated account owns an independent server-side session (`auth_sessions` row + `sess:<digest>`), linked per browser via a server-verified HTTP-only account group (`__Host-app_ag`) or per desktop via Electron `safeStorage`.
  - **Electron Main-Process Broker:** Renderer JS never holds raw tokens; `main.cjs` stores encrypted credentials and proxies pinned HTTPS `net.fetch` calls with `Authorization: Bearer`.
  - **Deliberate JWT Cutover:** Users sign in again cleanly at cutover; `jsonwebtoken`, `JWT_SECRET`, and `localStorage` tokens are retired while `OTP_HMAC_SECRET` remains independent.

- **Key Phase 4A.1 Corrections Applied `[Proposed Design]`:**
  1. **Multi-Account Credential Reissuance:** Because HMAC digests cannot be reversed to recover prior opaque tokens, `POST /api/auth/switch-account` **rotates** the target linked account's credential atomically in Redis (`ROTATE_SESSION_CREDENTIAL_LUA`), minting a fresh `sid_...` cookie for that account's existing `sessionId` while leaving other linked accounts' sessions alive. Added group-bound `groupCsrfToken` so switching still works cleanly after the previously active account logs out.
  2. **Explicit Atomic Redis Lua Scripts & PG Compensating Actions:** Defined concrete Lua scripts for session creation, credential rotation, single-session revocation, and account-group hash mutations; documented explicit compensating cleanup without claiming cross-system PG+Redis distributed transactions.
  3. **Browser vs. Electron Credential Boundary Corrected:** Removed reliance on spoofable `x-client-header: electron` header checks. Split login into Web-only `POST /api/auth/login` (cookies only, never JSON tokens) and Electron-only `POST /api/auth/desktop/login` (blocked at web same-origin proxy + rejects forbidden browser headers `Origin`, `Referer`, `Sec-Fetch-*`, `Cookie`, and refuses CORS); enforced transport binding per session (`ct: "web"` vs `ct: "electron"`).
  4. **Electron 43 `safeStorage` Async & Linux Backend Enforcement:** Verified Electron 43 `safeStorage` APIs in `electron.d.ts` (`getSelectedStorageBackend()`, `isAsyncEncryptionAvailable()`, `encryptStringAsync()`, `decryptStringAsync()` with `shouldReEncrypt`). Rejects Linux `'basic_text'` / `'unknown'` backends for disk persistence, forbids `setUsePlainTextEncryption(true)`, and defines strict memory-only fallback when no OS secret service is available.
  5. **Vercel Routing Evaluated with Services Beta:** Evaluated single-project `vercel.json` `services` (`frontend` + `backend`, `/api/(.*)` -> `backend`, `/(.*)` -> `frontend`), gated on a mandatory Phase 4B Beta deployment spike with a concrete Two-Project + Edge Middleware fallback.
  6. **Redis Data Minimization:** Removed all PII (`email`, `fullName`, `username`, `role`) from Redis `mgrp` hashes; Redis stores only IDs (`userId` -> `{ sid, addedAt }`) and session lookups fetch live profile/role rows from PostgreSQL.
  7. **Locked Product Session Policies & Registry/Upstash Sizing:** Applied finalized `24h/24h` standard and `14d/30d` Remember-Me policies, forced global re-login on authenticated `changePassword` (`auth_version++` + revoke all), capped linked accounts at `5` (Web & Electron), defined bounded 90-day registry cleanup & pagination, and added a parameterized Upstash command budget formula.

---

## 2. Existing Authentication Architecture `[Verified Existing]`

Inspection of the repository establishes the current state (post-Phase 3.1):

### 2.1 Backend Auth & Session Dependencies

| Component | Verified Implementation Details |
| :--- | :--- |
| **Token Issuance (`backend/services/authService.js`)** | `generateToken(userId)` (line 37) signs `{ userId }` with `jwt.sign(..., env.JWT_SECRET, { expiresIn: env.JWT_EXPIRES_IN })` (default `7d`). `backend/config/env.js` (lines 157–167) falls back in dev/test to `sha256("dev-otp-hmac:" + JWT_SECRET)` if `OTP_HMAC_SECRET` is omitted, while production already requires an explicit 32-byte `base64url` `OTP_HMAC_SECRET`. |
| **Login Cookie + Body Leak (`backend/controllers/authController.js`)** | `login` (lines 81–93) sets `token` cookie (`httpOnly: true`, `secure: NODE_ENV === 'production'`, `sameSite: NODE_ENV === 'production' ? 'none' : 'lax'`, `maxAge: rememberMe ? 30d : 24h`) **and** returns `token` in the JSON body. |
| **Logout Cookie Bug (`authController.js`)** | `logout` (lines 186–192) calls `res.clearCookie('token')` without `{ httpOnly, secure, sameSite, path }` options and performs **no** server-side invalidation. |
| **Unauthenticated Switch (`authRoutes.js`, `authController.js`)** | `POST /api/auth/switch-account` (`authRoutes.js` line 24) has **no** `auth` middleware; `switchAccount` (lines 195–234) verifies any JWT from `req.body.token`, queries `userRepository.findById` **without checking `user.isActive`**, unconditionally sets a `30d` cookie, and returns `token` in JSON. |
| **Duplicated Auth Middlewares (`authMiddleware.js`, `adminMiddleware.js`)** | Both duplicate Bearer/cookie extraction, `jwt.verify`, `userRepository.findById`, and `user.isActive`. `adminMiddleware.js` omits `req.timezone` setup and exposes `error.message` on `401`. |
| **Route Protection & Limiters (`app.js`, `sessionRoutes.js`, `rateLimiter.js`)** | All 12 non-public route modules mount `auth` or `adminAuth`. `sessionRoutes.js` applies `heavyLimiter` (`1000/15m`, `fixedWindow`, `failOpen: true`), `sessionExpensiveLimiter` (`60/15m`, `slidingWindow`, `failOpen: false`), and `sessionHeavyReadLimiter` (`20/15m`, `slidingWindow`, `failOpen: false`) **post-`auth`** keying on `req.user.id`. `rateLimiter.js` disables Upstash `analytics: false`. |
| **Revocation Gaps** | `changePassword`, `resetPassword`, `adminController.updateUser`, `adminController.removeUsers`, and CLI `backend/scripts/manageUserRole.js` (`set-admin` / `set-user`) mutate passwords, roles, or active status with **zero** session invalidation. |
| **Table Name Collision (`backend/db/schema/sessions.js`)** | PostgreSQL **already has table `sessions`** for focus-execution telemetry (`client_session_id`, `uq_sessions_one_active_per_user`). Auth session metadata must use a distinct table name (`auth_sessions`). |
| **Redis Adapter (`redisClient.js`)** | Phase 4B.1 added Set/Hash/`exists`/`expire` primitives across `UpstashRedisAdapter` and `NodeRedisAdapter`. Phase 4B.2 added `backend/config/sessionPolicy.js` (`SESSION_RENEWAL_INTERVAL_SECONDS`), `backend/infrastructure/redis/sessionStore.js` (atomic Lua session scripts), `backend/repositories/authSessionRepository.js`, and `backend/services/sessionAuthService.js`. Phase 4B.3 added transitional opaque auth endpoints (`/api/auth/session/login`, `/api/auth/desktop/login`, `/api/auth/session/me`, `/api/auth/session/logout`, `/api/auth/session/logout-all`, `/api/auth/session/devices`), `sessionAuthMiddleware.js`, `csrfMiddleware.js`, `sessionCookies.js`, `authVersion` lifecycle revocation, and Vite dev `/api` proxy alongside active JWT routes (transitional endpoints map to `/api/auth/login`, `/api/auth/me`, `/api/auth/logout` once frontend/Electron cutover lands in Phase 4B.5–4B.7). |

### 2.2 Frontend & Electron State

| Component | Verified Implementation Details |
| :--- | :--- |
| **`requestService.js` & `AuthContext.jsx`** | `RequestService` targets `${import.meta.env.VITE_API_URL}${endpoint}` with `credentials: "include"`, never sending Bearer tokens or timeouts. `AuthContext.jsx` tracks `user`, calls `clearUserTransientState()`, `rlTrackingService.setActiveUser()`, and `useUIStore.getState().initSidebarForUser()`. `frontend/src/stores/authStore.js` is unused. |
| **`MultiAccountContext.jsx` & `SignIn.jsx`** | Persists raw JWTs in `localStorage["app_saved_accounts"]` and `localStorage["app_token_<userId>"]`. `Sidebar.jsx`, `Topbar.jsx`, and `AccountActionsSection.jsx` call `clearAccountToken(userId)` alongside `logout()`. |
| **`AccountSwitcherModal.jsx` Add-Account Defect** | `handleAddAccount` (lines 40–48) calls **`await logout()`** before navigating to `/login`. Once `logout()` revokes server sessions, this bug would destroy Account A's session before Account B can be linked. |
| **`frontend/vercel.json` & `electron/`** | `frontend/vercel.json` only has `"/(.*) -> /index.html"`. `electron/main.cjs` loads `../dist/index.html` (`file://`), omits `sandbox: true`, leaves `devTools: true` always on, lacks `will-navigate` / `setWindowOpenHandler`, validates zero schemes in `shell.openExternal`, and `frontend/vite.config.js` lacks `base: "./"`. |
| **Electron 43 `safeStorage` APIs (`electron.d.ts`)** | `frontend/package.json` specifies `electron: ^43.2.0`. Installed `electron.d.ts` lines 11826–11901 expose `getSelectedStorageBackend()`, `isEncryptionAvailable()`, `isAsyncEncryptionAvailable()`, `encryptStringAsync()`, `decryptStringAsync()` (returning `{ shouldReEncrypt, result }`), and `setUsePlainTextEncryption()`. |

---

## 3. Proposed Architecture & Session Store Evaluation `[Proposed Design]`

### 3.1 Session Architecture Comparison

| Dimension | Option A: Redis Only | Option B: `express-session` + Redis | Option C: Redis Active Store + PostgreSQL `auth_sessions` Registry *(Recommended)* |
| :--- | :--- | :--- | :--- |
| **Serverless & Upstash REST** | Native via REST (`GET`/`SET`/`EVAL`). | Poor: `connect-redis` targets TCP clients; requires custom `session.Store` shim + response hooks. | **Native.** Uses `@upstash/redis` REST directly with atomic Lua scripts. |
| **Multi-Client Transport** | Supports cookie + Bearer cleanly. | Built around single `connect.sid` cookie; clumsy for Electron Bearer & multi-account. | **Native.** Enforces strict per-session transport binding (`ct: 'web'` cookie-only, `ct: 'electron'` Bearer-only). |
| **Revocation & Consistency** | Fast Redis `DEL`; partial multi-key delete failure or flush leaves no DB backstop. | Lacks per-user global revocation index without custom tracking. | **Defense-in-depth.** Immediate Redis `DEL` + PostgreSQL `users.auth_version` checked on the already-required `users` query. |
| **Device Management** | Expired sessions disappear with zero history; metadata bloats Redis RAM. | Unsupported natively. | **Native.** Durable `auth_sessions` stores lightweight device history, `client_type`, timestamps, and revoke reason. |
| **Command Cost & Portability** | Low (`1 GET` inside throttle window); portable. | High (writes/extends on requests by default). | **Minimal (`1 GET` inside 15m throttle window); 100% portable** between Docker Compose and Vercel+Neon+Upstash. |

**Justification of Option C:** Because `authMiddleware` already runs `userRepository.findById` against PostgreSQL on every authenticated request (for `isActive`, `accountType`, `timezone`), adding `auth_sessions` for device management and checking `users.auth_version` adds **zero extra steady-state SQL queries** while guaranteeing global revocations cannot silently fail even if Redis key cleanup partially errors.

### 3.2 Vercel Same-Origin Hosting Evaluation (Vercel Services Beta Investigation) `[Verified Docs + Proposed Design]`

We evaluated Vercel's **Services (Beta)** documented at [vercel.com/docs/services](https://vercel.com/docs/services) and [vercel.com/docs/services/routing](https://vercel.com/docs/services/routing):

- **How Vercel Services Works (`[Verified Docs]`):**
  - A **single Vercel project** with root `vercel.json` declares independent services (`frontend`: `{ "root": "frontend/", "framework": "vite" }` and `backend`: `{ "root": "backend/", "framework": "express", "entrypoint": "app.js" }`) with ordered top-level `rewrites`:
    - `"/api/(.*)"` -> `{ "service": "backend" }` (preserves `/api/...` path; routes inside `backend` stay isolated)
    - `"/(.*)"` -> `{ "service": "frontend" }` (Vite SPA fallback applies only inside `frontend`)
  - Services are **private by default** unless routed; `vercel dev` runs all services locally; preview deployments bundle both cleanly under **one same-origin domain** without hardcoded deployment URLs.
- **Beta Limitations & Risks (`[Verified Docs]` + `[Unresolved Question]`):**
  - Services is still **Beta** (`services` replaced `experimentalServices`, which is deprecated/rejected for new projects created after July 6, 2026); standard per-service Vercel Function memory/timeout limits apply and service responses incur Fast Origin Transfer.
  - Unverified specifics in our workspace until tested: exact Express zero-config ESM detection when `entrypoint: "app.js"` runs inside `services.backend` on Vercel's Free/Hobby plan, environment variable scoping per service, and how `vercel.json` routes interact with blocking `/api/auth/desktop/*` from browser web origins.
- **Decision Policy:**
  - **Preferred Path:** Run a **minimal deployment spike** on a test Vercel branch using root `vercel.json` (`services` Beta) to verify `frontend` Vite build + SPA fallback, `backend/app.js` Express detection, `VITE_API_URL=/api`, and `req.ip` / `Origin` headers.
  - **Practical Fallback (if the Services Beta spike fails or shows Hobby/routing limitations):** Keep two Vercel projects (`frontend` + `backend`) and implement a lightweight dynamic `/api/*` reverse proxy in `frontend/middleware.js` (Vercel Edge Middleware) or `frontend/api/[...path].js` reading `BACKEND_API_ORIGIN` from environment variables (still avoiding hardcoded URLs in Git while keeping browser requests strictly same-origin—and explicitly blocking `/api/auth/desktop/*` from proxying!). Note also: `proxy -> backend` introduces 2 edge hops, so fallback staging must verify `trust proxy` IP extraction (`X-Forwarded-For` vs `x-real-ip`).

---

## 4. Product Session Security Policies `[Proposed Design]`

Define these centrally in backend configuration (`backend/config/sessionPolicy.js` / `env.js`, never duplicated as magic literals):

| Policy Parameter | Configured Value | Central Constant / Env Override | Notes |
| :--- | :--- | :--- | :--- |
| **Standard Login (`rememberMe: false`)** | **24h idle / 24h absolute** | `SESSION_STD_IDLE_SECONDS=86400`, `SESSION_STD_ABS_SECONDS=86400` | Browser cookie `Max-Age=86400`. Redis TTL = `min(86400, abs - now)`. |
| **Remember Me (`rememberMe: true`)** | **14d idle / 30d absolute** | `SESSION_RM_IDLE_SECONDS=1209600`, `SESSION_RM_ABS_SECONDS=2592000` | Browser cookie `Max-Age=2592000`. Redis TTL capped strictly at `abs - now`. |
| **Sliding Renewal Throttle** | **15 minutes** (`900s`) | `SESSION_RENEWAL_INTERVAL_SECONDS` (default `900`) | Requests within 15m of `lastSeenAt` perform **only 1 Redis `GET`** (zero TTL writes). |
| **Authenticated `changePassword`** | **Revoke ALL active sessions** | Enforced policy | Increments `users.auth_version`, marks all `auth_sessions` revoked, purges `user_sess:<uid>`, clears web cookie, **requires fresh sign-in** (including current tab/device). |
| **Unauthenticated `resetPassword`** | **Revoke ALL active sessions** | Enforced policy | Identical global invalidation (`auth_version++` + purge `user_sess:<uid>` + PG revoke). |
| **Max Linked Accounts** | **5 per browser group / 5 per Electron vault** | `MAX_LINKED_ACCOUNTS=5` | Enforced server-side in `mgrp` on Web and in `main.cjs` `auth-vault` on Electron. |
| **Registry Retention (`auth_sessions`)** | **90 days** after expiry/revocation | `AUTH_SESSION_RETENTION_DAYS=90` | Bounded piggyback purge on login + paginated active listing (no background worker). |

---

## 5. Credential Format, Hashing & Redis Key Structures `[Proposed Design]`

### 5.1 Opaque Credential Wire Format

- **Generation:** `crypto.randomBytes(32)` (256-bit OS CSPRNG) encoded as unpadded 43-char `base64url`.
- **Non-Secret Type Prefixes:**
  - Active session token: `sid_<43-base64url>` (`/^sid_[A-Za-z0-9_-]{43}$/`)
  - Web browser account-group token: `grp_<43-base64url>` (`/^grp_[A-Za-z0-9_-]{43}$/`)
- **Why:** Pre-Redis regex rejection drops malformed headers/cookies in CPU (`0` Upstash commands); fixed prefixes allow reliable log redaction (`/\b(sid|grp)_[A-Za-z0-9_-]+\b/g`).

### 5.2 Hashing & Key Separation (`SESSION_HMAC_SECRET`)

- Dedicated 32-byte `base64url` `SESSION_HMAC_SECRET` (43 chars, validated via `isValidBase64Url32ByteSecret`), strictly independent of `OTP_HMAC_SECRET` (and after `JWT_SECRET` removal). Supports optional `SESSION_HMAC_SECRET_PREVIOUS` during key rotation.
- Digests (`64`-char lowercase hex via domain-separated `HMAC-SHA256`):
  - `sessionDigest = hmac("sid:" + rawSessionToken)`
  - `groupDigest = hmac("grp:" + rawGroupToken)`
- CSRF derivations (zero Redis storage):
  - Session CSRF token: `hmac("csrf:" + sessionId).slice(0, 32)`
  - Group CSRF token: `hmac("grp_csrf:" + groupId).slice(0, 32)`
- **Plaintext tokens are NEVER persisted** in Redis, PostgreSQL, browser JS storage, or logs.

### 5.3 Minimized Redis Keys & Payloads (No PII in Redis)

All keys use `buildRedisKey(parts, env.REDIS_KEY_PREFIX)` (default `"core"`):

| Key Pattern | Redis Type | Stored Value (Zero PII) | TTL Policy |
| :--- | :--- | :--- | :--- |
| `<prefix>:sess:<sessionDigest>` | String (JSON) | `{ "sid": uuid, "uid": uuid, "av": int, "ct": "web"\|"electron", "rm": bool, "gid": uuid\|null, "iat": unixSec, "abs": unixSec, "seen": unixSec }` | `min(idle, abs - now)` (always `> 0`, never exceeds `abs`; `idle` derived from `rm` via `sessionPolicy.js`) |
| `<prefix>:sess_id:<sessionId>` | String | `"<sessionDigest>"` | Same as matching `sess` key |
| `<prefix>:user_sess:<userId>` | Set | Members: `"<sessionDigest>"` | `30d + 60s` (`2592060s`) refreshed on insert; stale expired members pruned lazily |
| `<prefix>:mgrp:<groupDigest>` | Hash | Field `_meta`: `{ "gid": uuid, "createdAt": unixSec, "maxAbs": unixSec }` <br/> Field `<userId>`: `{ "sid": uuid, "addedAt": unixSec, "abs": unixSec }` | `min(30d, max(member.abs) - now)` (recomputed on add/remove; deleted when 0 members remain) |

**Redis Data Minimization Rules:**
- `mgrp` stores **only** `userId`, `sid`, timestamps, and group metadata—**no email addresses, usernames, full names, or roles**.
- When `GET /api/auth/accounts` enumerates linked accounts for the account switcher, the backend reads `mgrp`, verifies each member's active `sess_id:<sid>` + `sess:<digest>`, lazily removes expired/missing members (`HDEL`), and fetches live `{ id, username, email, fullName, accountType, isActive, authVersion }` from **PostgreSQL** only for verified members.

### 5.4 Atomic Redis Lua Scripts & PostgreSQL Consistency Model `[Proposed Design]`

**Core Consistency Guarantee:** PostgreSQL and Redis do **not** share distributed two-phase XA transactions. Instead, every multi-step mutation defines an explicit ordering, atomic single-RTT Redis Lua scripts, and compensating failure handling:

1. **Session Creation (`CREATE_SESSION_LUA`)** — executed **after** PG `INSERT INTO auth_sessions`:
   - `KEYS`: `[sessKey, sessIdKey, userSessSetKey, mgrpKey?]`
   - `ARGV`: `[sessJson, sessionDigest, ttlSec, userSessTtlSec, targetUserId?, mgrpMemberJson?, mgrpMetaJson?, maxAccounts, mgrpTtlSec?]`
   - Atomically sets `sess:<digest>` (`EX ttlSec`), sets `sess_id:<sid>` (`EX ttlSec`), executes `SADD user_sess:<uid> <sessionDigest>` + `EXPIRE user_sess <userSessTtl>`, and (if Web `mgrp` provided) verifies `HLEN mgrp <= maxAccounts` (accounting for `_meta` and updating existing `uid` idempotently), `HSET` `_meta` + `<uid>`, and `EXPIRE mgrp <mgrpTtl>`. Returns `'GROUP_LIMIT'` if already at 5 distinct other accounts (caller either rejects linking a 6th account or omits adding to group).
   - **Compensating Failure Rule:** Only return cookies/Electron token **after both** PostgreSQL `INSERT` and Redis `CREATE_SESSION_LUA` succeed. If `CREATE_SESSION_LUA` throws `RedisUnavailableError`, run compensating `UPDATE auth_sessions SET revoked_at = NOW(), revoke_reason = 'redis_init_failed' WHERE id = $1` (best-effort) and return **`503`**.

2. **Atomic Credential Rotation (`ROTATE_SESSION_CREDENTIAL_LUA`)** — used on `POST /api/auth/switch-account` to mint a fresh opaque token for an existing linked session without reversing hashes:
   - `KEYS`: `[oldSessKey, sessIdKey, userSessSetKey, newSessKey]`
   - `ARGV`: `[oldDigest, newDigest, newSessJson, newTtlSec, userSessTtlSec]`
   - Atomically checks:
     1. `GET oldSessKey` exists (else return `'MISSING'`).
     2. `GET sessIdKey == oldDigest` (guards against concurrent switch/rotation race—else return `'CONFLICT'`).
     3. `DEL oldSessKey`, `SET newSessKey <newSessJson> EX <newTtlSec>`, `SET sessIdKey <newDigest> EX <newTtlSec>`, `SREM userSessSetKey <oldDigest>`, `SADD userSessSetKey <newDigest>`, `EXPIRE userSessSetKey <userSessTtlSec>`.
     4. Return `'OK'`.
   - **Never overwrites `newDigest` silently if a concurrent switch already rotated or logged out the session.**

3. **Throttled Sliding Touch (`TOUCH_SESSION_LUA`):**
   - `KEYS`: `[sessKey, sessIdKey, mgrpKey?]`
   - `ARGV`: `[expectedDigest, updatedSessJson, clampedTtlSec, mgrpMaxTtlSec?]`
   - Checks `GET sessKey` exists AND `GET sessIdKey == expectedDigest` before writing `SET sessKey ... EX clampedTtlSec` + `EXPIRE sessIdKey clampedTtlSec` (and extends `mgrpKey` if needed without exceeding `30d`). Guards against resurrecting a concurrently logged-out or rotated session!

4. **Single-Session Revocation (`REVOKE_BY_SESSION_ID_LUA`):**
   - `KEYS`: `[sessIdKey, userSessSetKey, mgrpKey?]`
   - `ARGV`: `[prefixColonSessColon, targetUserId?]` (or passes computed `sessKey` directly after resolving `sessIdKey`—Wait: inside Lua, `local d = redis.call('GET', KEYS[1])` followed by `if d then redis.call('DEL', ARGV[1] .. d); redis.call('SREM', KEYS[2], d) end; redis.call('DEL', KEYS[1])` executes completely atomically in Redis/Upstash!). Also executes `HDEL mgrpKey <targetUserId>` (and deletes `mgrpKey` if `HLEN <= 1`, only `_meta` left) in the same atomic script!
   - **Failure Order:** Execute Redis revocation **first**. If Redis fails -> return **`503`** (never claim logout/device-revoke succeeded while Redis token stays live). Then update PostgreSQL `auth_sessions.revoked_at = NOW()`.

5. **Global User Revocation (Password Change/Reset, Deactivation, Role Change, `logout-all`):**
   - **Step 1 (Authoritative PG Transaction):** Transactionally mutate user (`passwordHash` / `isActive` / `accountType`) **and** increment `users.auth_version = auth_version + 1` **and** update `auth_sessions SET revoked_at = NOW(), revoke_reason = $reason WHERE user_id = $1 AND revoked_at IS NULL`.
   - **Step 2 (Redis Cleanup):** Read `SMEMBERS user_sess:<uid>`; execute Lua/pipelined `DEL` of all `sess:<d>`, reverse `sess_id:<sid>` lookups, and `user_sess:<uid>`.
   - **Why This Guarantees Consistency Even on Redis Failure:** Because every authenticated request verifies `session.av === user.authVersion` against PostgreSQL, **all previous sessions fail `401` immediately** upon PG commit—even if Step 2 Redis `DEL` encounters a transient failure.
- **Phase 4B.2 Implementation Note & Cluster Key-Slot Constraint:** Core single-session Lua operations (`CREATE_SESSION_LUA`, `TOUCH_SESSION_LUA`, `ROTATE_SESSION_CREDENTIAL_LUA`, `REVOKE_BY_SESSION_ID_LUA`) are implemented in `backend/infrastructure/redis/sessionStore.js`; account-group `mgrp` operations remain scheduled for Phase 4B.5+. Multi-key scripts operate across `sess:<digest>`, `sess_id:<sessionId>`, and `user_sess:<userId>` within a single logical database (supported natively on local Docker Redis and Upstash Serverless REST Redis; strict OSS multi-shard Redis Cluster deployments would require shared hash-tags or split single-key writes).

---

## 6. PostgreSQL Schema & Registry Lifecycle (`auth_sessions`) `[Proposed Design]`

Note: `backend/db/schema/sessions.js` (`sessions` table) remains untouched for focus tracking.

### 6.1 Proposed Schema Additions

- **`users` (`backend/db/schema/users.js`):**
  - Add `authVersion: integer("auth_version").notNull().default(1)`. Increment automatically inside `userRepository.update` whenever `passwordHash`, `accountType`, or `isActive = false` is updated (covering HTTP controllers **and** CLI `npm run set-admin`/`set-user`!).
- **`auth_sessions` (`backend/db/schema/authSessions.js`):**

```sql
CREATE TYPE auth_client_type AS ENUM ('web', 'electron');

CREATE TABLE auth_sessions (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_group_id   UUID, -- nullable logical link across accounts on same browser/vault
  client_type       auth_client_type NOT NULL,
  device_label      VARCHAR(100) NOT NULL DEFAULT 'Unknown device',
  remember_me       BOOLEAN NOT NULL DEFAULT FALSE,
  idle_ttl_seconds  INTEGER NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_active_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at        TIMESTAMPTZ NOT NULL, -- exact absolute expiry timestamp
  revoked_at        TIMESTAMPTZ,
  revoke_reason     VARCHAR(50)
);

CREATE INDEX idx_auth_sessions_user_active
  ON auth_sessions (user_id, revoked_at, last_active_at);

CREATE INDEX idx_auth_sessions_user_cleanup
  ON auth_sessions (user_id, expires_at);

CREATE INDEX idx_auth_sessions_expires_at
  ON auth_sessions (expires_at);
```
*(Implemented in Phase 4B.1 via `backend/db/schema/authSessions.js` and migration `0004_auth_sessions_and_user_auth_version.sql`; credential generation/digest utilities live in `backend/infrastructure/security/sessionCrypto.js`.)*

### 6.2 Registry Growth, Pagination, Reconciliation & Privacy

- **Paginated Active Listing (`GET /api/auth/sessions?page=1&limit=20`):** Max `limit = 50`; returns `WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()` ordered by `last_active_at DESC`.
- **Expired Reconciliation (No Cron Needed):** When `GET /api/auth/sessions` loads a page of `revoked_at IS NULL` rows, it checks `sess_id:<id>` existence in Redis in one batch; rows missing in Redis are marked `revoked_at = NOW(), revoke_reason = 'expired'` lazily and excluded from the active list.
- **Revoked Retention & Bounded Cleanup:** Retain revoked/expired `auth_sessions` rows for **90 days** (`AUTH_SESSION_RETENTION_DAYS = 90`). On each successful `login` (or `GET /api/auth/sessions`), run a single bounded cleanup scoped to that user:
  `DELETE FROM auth_sessions WHERE id IN (SELECT id FROM auth_sessions WHERE user_id = $1 AND expires_at < NOW() - INTERVAL '90 days' LIMIT 50)` (and similarly for rows where `revoked_at < NOW() - INTERVAL '90 days'`). Avoids full-table locks and requires zero background workers.
- **Device Label Privacy:** Coarse OS/browser family only (e.g., `"Firefox on Linux"`, `"Chrome on Windows"`, `"Desktop Client on macOS"`). Zero browser/canvas/hardware fingerprinting and zero permanent raw IP storage.

---

## 7. Browser vs. Electron Transport Boundary & Web Auth Flow `[Proposed Design]`

### 7.1 Eliminating Spoofable `x-client-header` Trust Boundary

A client-supplied header (`x-client-header: electron`) can be set arbitrarily by browser JavaScript (e.g., via same-origin XSS). To guarantee **web origins can never obtain raw opaque credentials in JSON**:

| Evaluated Option | How It Works | Security & Operational Assessment |
| :--- | :--- | :--- |
| **A. Dedicated Desktop Endpoint + Web Proxy Exclusion + Forbidden Browser Header Rejection** *(Recommended)* | **Web:** `POST /api/auth/login` ALWAYS returns `HttpOnly` cookies only (never raw token JSON). <br/>**Desktop:** `POST /api/auth/desktop/login` ALWAYS returns Bearer JSON (never cookies), is **blocked at the frontend same-origin proxy (`404`)**, refuses CORS (`Access-Control-Allow-Origin` omitted on `OPTIONS`/preflight), and **rejects (`403`)** any request containing browser-identifying headers (`Origin`, `Referer`, `Cookie`, `Sec-Fetch-Site`, `Sec-Fetch-Dest`, or `Sec-Fetch-Mode` values `'navigate'`/`'same-origin'`/`'no-cors'`; note Node/Undici `fetch` omits `Origin`/`Sec-Fetch-Site` while sending `Sec-Fetch-Mode: cors`). *(Note: enforces native transport separation, not cryptographic attestation of an official Electron binary.)* | **Simplest defensible solution.** W3C Fetch Standard forbids browser JS from removing/spoofing `Origin` and `Sec-Fetch-Site`; browser calls on web proxy fail (`404`), and direct cross-origin browser calls always include `Origin` + `Sec-Fetch-Site` -> `403`. Zero OAuth redirect complexity. |
| **B. Separate Desktop API Origin** | Host backend on `api.legacy-brand.app` with web proxy routing only `/api/web/*` (or stripping `/desktop/*`). | Compatible enhancement on top of Option A; adds DNS/project complexity not strictly needed if same-origin proxy explicitly blocks `/api/auth/desktop/*`. |
| **C. System Browser Auth Code + PKCE (`legacy-brand://`)** | Open system browser for web login -> redirect `legacy-brand://callback?code=...` -> `main.cjs` exchanges `code + code_verifier` for Bearer token. | Strongest for SSO/WebAuthn/passkeys, but unnecessary UX/OS-protocol overhead while auth is first-party email+password. Clean future upgrade path on top of Option A. |

**Mandatory Server-Side Session Transport Binding (`sess.ct`):**
- Every session stored in Redis carries `"ct": "web"` (created only by `/api/auth/login`) or `"ct": "electron"` (created only by `/api/auth/desktop/login`).
- `resolveSession` rejects `ct === "web"` if presented in `Authorization: Bearer`, and rejects `ct === "electron"` if presented in a cookie!
- `Authorization` header takes strict precedence without fallback: if `Authorization` is present on a request, **never fall back to cookies** even if the header is malformed.

### 7.2 Web Cookie Configuration & 3-Layer CSRF Protection

- **Cookies:** `__Host-app_sid` (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no `Domain`) & `__Host-app_ag` (same attributes). In local HTTP `development`, omit `__Host-` prefix (`app_sid`, `app_ag`) and set `secure: false` while keeping `httpOnly: true, sameSite: 'lax', path: '/'`.
- **Cookie Clearing Bug Fix:** `res.clearCookie` must always pass `{ httpOnly: true, secure, sameSite: 'lax', path: '/' }` matching creation attributes identically.
- **3-Layer CSRF Defense (Cookie Transport Only):**
  1. `SameSite=Lax` + `__Host-` host-only cookie lock.
  2. Fetch Metadata & Origin check on unsafe methods (`POST`, `PUT`, `PATCH`, `DELETE`): reject `Sec-Fetch-Site === "cross-site"`, require `Origin` (or fallback `Referer` origin; never allow both missing) to match `ALLOWED_ORIGINS`.
  3. Memory-only `X-CSRF-Token` verified via `crypto.timingSafeEqual`:
     - Session routes validate against `HMAC("csrf:" + req.auth.sessionId)`.
     - Group routes (`/switch-account`, `/accounts/remove`) validate against `HMAC("grp_csrf:" + group.gid)`.

### 7.3 Web Authentication Sequence (Login + CSRF + API Request)

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser SPA (React)
    participant PX as Same-Origin Proxy (/api/*)
    participant BE as Express Backend
    participant R as Redis (sess + mgrp)
    participant PG as PostgreSQL (users + auth_sessions)

    B->>PX: POST /api/auth/login {usernameOrEmail, password, rememberMe}
    PX->>BE: Forward + Origin + trusted IP
    BE->>PG: Verify user (bcrypt, isEmailVerified, isActive)
    BE->>PG: INSERT auth_sessions (client_type='web', ttl, expires_at) RETURNING id
    BE->>R: EXEC CREATE_SESSION_LUA (sess, sess_id, user_sess, mgrp hash ID-only)
    alt Redis fails
        BE->>PG: Compensating UPDATE auth_sessions SET revoked_at=NOW(), revoke_reason='redis_init_failed'
        BE-->>B: 503 AUTH_UNAVAILABLE (NO cookies issued)
    else Both succeed
        BE-->>B: 200 Set-Cookie: __Host-app_sid, __Host-app_ag (HttpOnly, Secure, SameSite=Lax)<br/>JSON: { success: true, user, csrfToken, groupCsrfToken } (ZERO raw tokens!)
    end

    Note over B,PG: Authenticated Request (Steady State inside 15m throttle)
    B->>PX: POST /api/session + Cookies + X-CSRF-Token + x-account-id
    PX->>BE: Forward
    BE->>BE: CSRF check (Origin, Sec-Fetch-Site, X-CSRF-Token) & token regex check
    BE->>R: GET core:sess:<digest> (verify ct === 'web' & abs > now)
    BE->>PG: SELECT user (check isActive & authVersion === sess.av)
    BE->>BE: Check x-account-id === user.id (else 409)
    BE-->>B: 201 Created
```

---

## 8. Electron 43 `safeStorage` & Broker Architecture `[Proposed Design]`

### 8.1 Electron 43 `safeStorage` Corrections (`[Verified in electron.d.ts]`)

Electron `43.2.0` (`frontend/package.json`) provides both synchronous (legacy/deprecated) and asynchronous `safeStorage` APIs in `electron.d.ts`:

- **Linux Backend Check (`getSelectedStorageBackend()`):**
  - After `app.whenReady()`, on `process.platform === 'linux'`, call `safeStorage.getSelectedStorageBackend()`.
  - Permitted for persistent encrypted storage: `'gnome_libsecret'`, `'kwallet'`, `'kwallet5'`, `'kwallet6'`.
  - **MUST REJECT `'basic_text'` and `'unknown'`** for persistent storage! Never call `safeStorage.setUsePlainTextEncryption(true)` for persistent credentials.
- **Asynchronous Encryption & Key Rotation (`isAsyncEncryptionAvailable`, `encryptStringAsync`, `decryptStringAsync`):**
  - Prefer `await safeStorage.isAsyncEncryptionAvailable()` + `await safeStorage.encryptStringAsync(token)` / `await safeStorage.decryptStringAsync(buf)`.
  - Always inspect `{ shouldReEncrypt, result }` returned by `decryptStringAsync`: if `shouldReEncrypt === true` (OS keychain key rotated or backend upgraded), immediately re-encrypt `result` via `encryptStringAsync` and atomically rewrite `auth-vault.json` (`0o600`).
- **Fallback Behavior When Secure Storage Is Unavailable (`!isAsyncEncryptionAvailable()` or Linux `'basic_text'` / `'unknown'`):**
  - **NEVER fall back to plaintext or `basic_text` disk storage.**
  - Switch vault to **memory-only ephemeral session mode**: keep opaque Bearer tokens solely in a main-process in-memory `Map`, delete any legacy vault file if unreadable, and expose `{ persistentStorageAvailable: false }` via `auth:status` so the UI clearly informs the user that sessions will clear on app close unless an OS keyring is enabled.
- **OS-Keychain Key-Provider Failure / Corrupt Vault Handling:**
  - If `decryptStringAsync` throws (e.g., user reset OS keyring or vault file corrupted/tampered), catch cleanly, discard only the unrecoverable encrypted entry (preserving valid entries if per-account ciphertexts, or resetting vault cleanly), and force re-login rather than crashing `main.cjs`.
- **Threat Boundary Clarification (At-Rest vs. Compromised Local OS User):**
  - `safeStorage` protects credentials **at rest on disk** (e.g., offline disk theft, backup exposure, casual file read by another OS user given `0o600` perms, and renderer XSS). It does **not** protect against malicious code executing interactively **as the same authenticated OS user** (who already holds permissions to query GNOME Keyring / macOS Keychain / Windows DPAPI or attach to the Electron process).

### 8.2 Main-Process API Broker & Electron Auth Sequence

- **Narrow IPC Surface (`preload.cjs`):** `api.request`, `auth.desktopLogin`, `auth.switchAccount`, `auth.logout`, `auth.logoutAll`, `auth.removeAccount`, `auth.listAccounts`, `auth.status`.
- **Main-Process Guardrails (`main.cjs`):** Verify `event.senderFrame.url` origin; enforce `API_BASE_URL` HTTPS in packaged builds (not renderer-configurable); validate `method` (`GET`/`POST`/`PUT`/`PATCH`/`DELETE`) and `path` (`/^[a-zA-Z0-9/_-]+$/` under `/api`, no `..`, `//`, scheme, or raw `Authorization`/`Cookie` headers); strip any `sessionToken`/`set-cookie` before returning `{ status, ok, data }` to renderer; set `sandbox: true`, `devTools: !app.isPackaged`, `will-navigate` / `setWindowOpenHandler` lockdown, `shell.openExternal` HTTPS/HTTP allowlist, Vite `base: "./"`, and `HashRouter`.
- **Vault Cap:** Enforces `MAX_LINKED_ACCOUNTS = 5` in `auth-vault.json`.

```mermaid
sequenceDiagram
    autonumber
    participant R as Electron Renderer (HashRouter)
    participant P as preload.cjs
    participant M as main.cjs (Broker + safeStorage Async)
    participant BE as Backend (/api/auth/desktop/*)

    R->>P: auth.desktopLogin({ usernameOrEmail, password, rememberMe })
    P->>M: ipcRenderer.invoke('auth:desktopLogin', payload)
    M->>M: Verify senderFrame; enforce HLEN <= 5 vault limit
    M->>BE: POST /api/auth/desktop/login (Direct TLS; NO Origin / Sec-Fetch / Cookie)
    BE-->>M: 200 { success: true, user, sessionToken (sid_...), expiresAt }
    alt Secure OS backend available (not Linux basic_text)
        M->>M: enc = await safeStorage.encryptStringAsync(sessionToken)
        M->>M: Write encrypted entry to auth-vault.json (0600, atomic rename)
    else Keyring unavailable / basic_text
        M->>M: Store token ONLY in main-process memory Map (persistentStorageAvailable=false)
    end
    M-->>R: { success: true, user, persistentStorageAvailable } (NO token to renderer!)

    Note over R,BE: Restart + Re-Encrypt Check + Request
    R->>M: ipcRenderer.invoke('api:request', { method: 'GET', path: '/auth/me' })
    M->>M: { shouldReEncrypt, result: tok } = await safeStorage.decryptStringAsync(enc)
    opt shouldReEncrypt === true
        M->>M: Re-encrypt with encryptStringAsync(tok) & update auth-vault.json
    end
    M->>BE: GET /api/auth/me (Authorization: Bearer tok, x-account-id: activeUid)
    alt 401 Expired/Revoked
        BE-->>M: 401
        M->>M: Erase dead account token from auth-vault.json / memory Map
        M-->>R: { status: 401, ok: false }
    else 200 OK
        BE-->>M: 200 { user }
        M-->>R: { status: 200, ok: true, data: { user } }
    end
```

---

## 9. Multi-Account Architecture & Credential Reissuance `[Proposed Design]`

### 9.1 Why Reissuance Is Required & How Switching Works

Because `mgrp:<groupDigest>` and `sess:<sessionDigest>` only store HMAC-SHA256 digests (`sid_...` is **never** kept in plaintext after issuance), switching from Account B back to Account A cannot "re-send" Account A's old plaintext token—the server has no copy of `rawTokA_1`. Instead, switching **atomically rotates Account A's credential** (`ROTATE_SESSION_CREDENTIAL_LUA`), issuing a fresh opaque credential `rawTokA_2` in the `__Host-app_sid` cookie for Account A's existing `auth_sessions.id` (`sidA`), invalidating `digestA_1`, and preserving `sidB` (`sess:<digestB>`) intact in `mgrp`!

### 9.2 Complete Multi-Account Behaviors

1. **Initial & Additional Linking (`MAX_LINKED_ACCOUNTS = 5`):**
   - First login on Web sets `__Host-app_sid` + `__Host-app_ag` (`mgrp` with 1 member `<userIdA -> { sidA }>`).
   - Fix `AccountSwitcherModal.jsx` `handleAddAccount` so clicking "Add workspace account" navigates to `/login` **without calling `await logout()`** (keeping Account A's server session alive).
   - Subsequent `POST /api/auth/login` carrying valid `__Host-app_ag` verifies `<userIdB>` count (`<= 5`, otherwise `409 MAX_LINKED_ACCOUNTS`), adds `<userIdB -> { sidB }>` to `mgrp`, and sets `__Host-app_sid = rawTokB_1`.
2. **Enumerating Linked Accounts When Active Account Logged Out (`GET /api/auth/accounts`):**
   - If User B logs out (`POST /api/auth/logout`), `__Host-app_sid` is cleared and User B is deleted from `mgrp`, **while `__Host-app_ag` stays set** with User A still inside `mgrp`.
   - When `/login` or `SignIn.jsx` calls `GET /api/auth/accounts` (cookie `__Host-app_ag`), the server reads `mgrp`, verifies active `sess` keys in Redis, lazily `HDEL`s expired entries, queries PostgreSQL for fresh non-sensitive display info (`id, username, email, fullName, type`) for valid active members, and returns `{ accounts, activeUserId, groupCsrfToken }`—replacing `localStorage["app_saved_accounts"]` entirely!
3. **Switching Accounts (`POST /api/auth/switch-account`) Verification Checklist:**
   - Verify `__Host-app_ag` cookie syntax & Redis `mgrp:<groupDigest>` existence.
   - Verify **group-bound CSRF protection**: `Origin`/`Referer` + `Sec-Fetch-Site !== "cross-site"` + `X-CSRF-Token` matching `groupCsrfToken` (works even when `__Host-app_sid` is absent!).
   - Verify `targetUserId` exists inside Redis `mgrp` (reject arbitrary `req.body.targetUserId` with `403 ACCOUNT_NOT_LINKED`).
   - Verify `sess_id:<targetSid>` and `sess:<oldDigest>` exist and `abs > nowSec` (else `HDEL` target from `mgrp` and return `401 requireLogin`).
   - Fetch PostgreSQL `users` + `auth_sessions` row (`targetSid`): verify `user.isActive`, `sess.av === user.authVersion`, and `pgSession.revokedAt === null`.
   - Mint fresh 256-bit `rawTok_new`, execute `ROTATE_SESSION_CREDENTIAL_LUA` (updating `sess`, `sess_id`, and `user_sess` atomically; on `'CONFLICT'` or `'MISSING'`, fail cleanly without mutating cookie), keep all other `mgrp` members untouched, set `__Host-app_sid = rawTok_new` (`Max-Age` matching remaining `abs - now`), and return `{ success: true, user, csrfToken, groupCsrfToken }`.
4. **Account-Group & Per-Account Expiry / Removal:**
   - **Per-Account Expiry:** Each member follows its own `24h` (`!rememberMe`) or `14d/30d` (`rememberMe`) TTL independently; lazy pruning removes dead members from `mgrp` without affecting active siblings.
   - **Unlink One Account (`POST /api/auth/accounts/:userId/remove`):** Protected by `__Host-app_ag` + `groupCsrfToken`; only accepts `:userId` present in `mgrp`; revokes that member's `sess` + `auth_sessions` (`account_unlinked`) and `HDEL`s from `mgrp`; clears `__Host-app_sid` if removed user was active; deletes `mgrp` & clears `__Host-app_ag` if 0 members left.
   - **Deactivation / Password Reset of One Account:** Purges only that user's `user_sess` + bumps only their `auth_version`; other users on the same browser group remain authenticated and unaffected.
5. **Concurrent Tabs & Switch Races:**
   - Every authenticated request carries `x-account-id: <tabUser.id>`. Server rejects any mismatch against resolved `user.id` with **`409 ACCOUNT_CONTEXT_MISMATCH`** (zero cross-user writes).
   - `BroadcastChannel('app-auth')` notifies sibling tabs to call `clearUserTransientState()` and re-fetch `/auth/me` immediately upon switch/logout.

### 9.3 Updated Multi-Account Reissuance Sequence (Including Logged-Out Active State)

```mermaid
sequenceDiagram
    autonumber
    participant UI as Browser UI (/login or Switcher)
    participant BE as Express Backend
    participant R as Redis (mgrp + sess)
    participant PG as PostgreSQL

    Note over UI,PG: User B logged out (__Host-app_sid cleared), User A remains in __Host-app_ag
    UI->>BE: GET /api/auth/accounts (Cookie: __Host-app_ag)
    BE->>R: HGETALL core:mgrp:<groupDigest> -> verify sess_id:sidA exists
    BE->>PG: SELECT id, username, email, full_name, account_type FROM users WHERE id IN (A)
    BE-->>UI: 200 { accounts: [userA], activeUserId: null, groupCsrfToken }

    Note over UI,PG: User selects Account A
    UI->>BE: POST /api/auth/switch-account { targetUserId: A }<br/>Cookie: __Host-app_ag + X-CSRF-Token: groupCsrfToken + Origin
    BE->>BE: Verify Origin, Sec-Fetch-Site, & HMAC("grp_csrf:" + gid)
    BE->>R: HGET mgrp A -> sidA; GET sess_id:sidA -> oldDigestA; GET sess:oldDigestA
    BE->>PG: Verify users(A).isActive, authVersion === sess.av, & auth_sessions(sidA).revoked_at IS NULL
    BE->>BE: Generate new 256-bit rawTokA_new + newDigestA
    BE->>R: EXEC ROTATE_SESSION_CREDENTIAL_LUA (DEL oldDigestA, SET newDigestA, update sess_id & user_sess)
    alt Lua returned CONFLICT or MISSING
        BE-->>UI: 409/401 { requireLogin: true }
    else OK
        BE->>PG: UPDATE auth_sessions SET last_active_at=NOW() WHERE id=sidA
        BE-->>UI: 200 Set-Cookie: __Host-app_sid=rawTokA_new<br/>JSON: { user: userA, csrfToken: sessionCsrfA, groupCsrfToken }
    end
```

---

## 10. Final Lifecycle & Revocation Behavior `[Proposed Design]`

| Event | PostgreSQL Action | Redis Action | Client / Recovery Effect |
| :--- | :--- | :--- | :--- |
| **Login (`web` / `desktop`)** | `INSERT auth_sessions`, `UPDATE users.last_login_at`, bounded 90d cleanup (`LIMIT 50`) | `CREATE_SESSION_LUA` (`sess`, `sess_id`, `user_sess`, optional `mgrp` max 5) | Return creds only after both succeed. On Redis failure, revoke PG row & return `503`. |
| **Logout (Active)** | `UPDATE auth_sessions SET revoked_at=NOW(), revoke_reason='logout'` | `REVOKE_BY_SESSION_ID_LUA` (del `sess`, `sess_id`, `SREM user_sess`, `HDEL mgrp`) | Redis first (`503` if down). Clear `__Host-app_sid` (`{httpOnly, secure, sameSite:'lax', path:'/'}`). Keep `__Host-app_ag` if siblings remain. |
| **Logout All (`POST /auth/logout-all`)** | TX: `auth_version++` + `UPDATE auth_sessions SET revoked_at=NOW(), revoke_reason='logout_all'` | Fetch `SMEMBERS user_sess:<uid>` -> `DEL` all `sess`, `sess_id`, `user_sess` | PG `auth_version++` neutralizes all sessions even if Redis cleanup partially errors. |
| **Authenticated `changePassword`** | TX: new `passwordHash` + **`auth_version++`** + revoke ALL `auth_sessions` (`password_change`) | Purge ALL `user_sess:<uid>` (`sess`, `sess_id`, `user_sess`) | Web clears active cookie & removes user from `mgrp`; **current and all other sessions require fresh login**. |
| **`resetPassword` (OTP)** | TX: new `passwordHash` + **`auth_version++`** + revoke ALL `auth_sessions` (`password_reset`) | `CONSUME_OTP_LUA` + purge ALL `user_sess:<uid>` | Global immediate `401` across all devices. |
| **Deactivate (`isActive=false`) / Role Change** | TX (via `userRepository.update`): update field + **`auth_version++`** + revoke ALL `auth_sessions` | Purge ALL `user_sess:<uid>` (best-effort if CLI script `manageUserRole.js`) | Immediate `401` across HTTP & CLI updates via `auth_version` check. |
| **Admin User Deletion** | `DELETE FROM users WHERE id=$1` (`CASCADE` deletes `auth_sessions`) | Snapshot `SMEMBERS user_sess:<uid>` pre-delete -> `DEL` all keys | `userRepository.findById` returns `null` -> `401` even if Redis cleanup missed a key. |
| **Multi-Account Switch** | Verify `user.isActive`, `authVersion`, `pgSession.revokedAt IS NULL`; update `last_active_at` | `ROTATE_SESSION_CREDENTIAL_LUA` (new token for target `sid`; siblings untouched) | `__Host-app_sid` replaced; `x-account-id` + `BroadcastChannel` sync tabs. |
| **Account Unlink (`accounts/:uid/remove`)** | `UPDATE auth_sessions SET revoked_at=NOW(), revoke_reason='account_unlinked'` | `REVOKE_BY_SESSION_ID_LUA` + `HDEL mgrp` (clear `mgrp` if empty) | Removes only target user; sibling accounts stay logged in. |
| **Device Revoke (`DELETE /sessions/:id`)** | Scoped `WHERE id=$1 AND user_id=$2`; set `revoked_at=NOW(), revoke_reason='user_revoked_device'` | `REVOKE_BY_SESSION_ID_LUA` **first** (`503` if Redis down) | Single device terminated; other devices unaffected. |
| **TTL Expiration** | Lazy reconciliation on `GET /api/auth/sessions` (`revoked_at=NOW(), revoke_reason='expired'`) | Auto-evicted by Redis TTL (`<= abs`) | `401` on next request; Electron erases expired vault entry. |

---

## 11. Upstash Redis Command Budget `[Proposed Design]`

Because `rateLimiter.js` disables Upstash analytics (`analytics: false`) and `heavyLimiter` uses `fixedWindow` while auth endpoints use `slidingWindow`:

### 11.1 Per-Operation Command Breakdown

- **Steady-State Authenticated Request** (within `SESSION_RENEWAL_INTERVAL_SECONDS`, default `900s`):
  - Session resolution: **`1` `GET`** (`core:sess:<digest>`)
  - Rate limiting: **`1` call** (`EVAL`/`INCR` in `@upstash/ratelimit`)
  - **Total: `2` Redis calls/request.**
- **Throttled Sliding Renewal Request** (`>= 900s` since `seen`):
  - `+1` `EVAL` (`TOUCH_SESSION_LUA` updating `sess`, `sess_id`, optional `mgrp` TTL) -> **`3` Redis calls** on that request.
- **Login (Web):** `1` `EVAL` (`CREATE_SESSION_LUA`) + `1` (`loginLimiter`) = **`2`–`3` calls**.
- **Account Switch (Web):** `1` (`HGET`) + `2` (`GET sess_id` + `GET sess`) + `1` (`EVAL ROTATE_SESSION_CREDENTIAL_LUA`) + `1` (`loginLimiter`) = **`5` calls**.

### 11.2 Parameterized Monthly Usage Formula

Let:
- $R$ = total authenticated HTTP requests/day across all active sessions
- $W$ = number of distinct active-user 15-minute renewal intervals/day ($W \le R$, bounded by $\text{active users} \times \text{active hours} \times 4$)
- $A$ = daily logins + logouts + account switches + revocations

$$\text{Monthly Commands} \approx 30 \times \bigl(2R + 1W + 4A\bigr)$$

- **Evaluation of `900s` (15-min) Threshold:** With 30-second focus timer checkpoints (`PATCH /api/session/:id/progress`, `30` requests per 15-min block), a 15-minute throttle avoids `29` redundant `SET`/`EXPIRE` writes per block—cutting session write traffic by **~96.7%** during active Pomodoro sessions!
- **Parameterized Scenarios** *(no DAU invented)*:
  - *Example A (Light usage: $R = 5{,}000$/day, $W = 400$/day, $A = 100$/day):* $30 \times (10{,}000 + 400 + 400) \approx 324{,}000$ commands/month (fits 500k free-tier headroom with `RENEWAL_INTERVAL=900`).
  - *Example B (Moderate usage: $R = 25{,}000$/day, $W = 2{,}000$/day, $A = 500$/day):* $30 \times (50{,}000 + 2{,}000 + 2{,}000) \approx 1.62\text{M}$ commands/month (exceeds 500k free tier regardless of renewal threshold because of $2R$ read+ratelimit base -> triggers Upstash pay-as-you-go / Pro upgrade, where `noeviction` configuration should also be verified).
- **Keep Configurable:** Expose `SESSION_RENEWAL_INTERVAL_SECONDS` (default `900`) in `backend/config/env.js`.

---

## 12. Security Threat Model & Failure Behavior `[Proposed Design]`

### 12.1 Additional Security Review Checklist

| Scenario | Threat / Edge Case | Design Mitigation & Residual Risk |
| :--- | :--- | :--- |
| **Group Credential Theft (`__Host-app_ag`)** | Attacker steals `__Host-app_ag` cookie -> gains ability to call `/switch-account` to mint an active session for any still-valid member inside `mgrp`. | Treat `__Host-app_ag` identically to `__Host-app_sid` (`__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax`, 256-bit CSPRNG, HMAC-hashed in Redis). Revoking all user sessions (`auth_version++` + `user_sess`) immediately neutralizes that user even if still listed in a stolen `mgrp`. *Residual risk:* OS-level cookie theft exposes linked active accounts until expired or individually revoked. |
| **Account-Group CSRF** | Cross-site attacker submits `POST /api/auth/switch-account` or `/accounts/:id/remove` using ambient `__Host-app_ag` after active user logged out. | Enforce `SameSite=Lax` + `Origin`/`Sec-Fetch-Site` + `X-CSRF-Token` verified against **`HMAC("grp_csrf:" + group.gid)`** returned by `GET /api/auth/accounts` (independent of having an active session). |
| **Session Switching Races** | Double-clicked switch or concurrent tab switch racing on the same `sid`. | `ROTATE_SESSION_CREDENTIAL_LUA` verifies `GET sess_id == oldDigest` before deleting/swapping; returns `409 CONFLICT` on loser rather than silently corrupting reverse indexes. |
| **Cookie Clearing Mismatches** | Browser ignores `clearCookie` when `sameSite`/`secure`/`path` differ from creation. | Centralized `clearSessionCookies(res, env)` always passes exact `{ httpOnly: true, secure, sameSite: 'lax', path: '/' }` options. Legacy migration also clears `{ sameSite: 'none', secure: true }` `'token'` cookie. |
| **Cross-Tab Account Mismatch** | Tab 1 (User A) writes after Tab 2 switched cookie to User B. | Frontend sends `x-account-id: <tabUser.id>`; backend returns **`409 ACCOUNT_CONTEXT_MISMATCH`** if mismatch; `BroadcastChannel('app-auth')` triggers `clearUserTransientState()` + reload in background tabs. |
| **Authorization Header Precedence** | Attacker or bug sends malformed `Authorization` header expecting middleware to fall back to ambient cookie. | Strict rule: if `req.headers.authorization` is present at all, parse strictly as `Bearer <sid_...>` (`ct === 'electron'`); **never fall back to cookies**. |
| **Electron IPC Sender Validation** | Untrusted frame/popup calls `ipcRenderer.invoke('api:request', ...)`. | Every IPC handler checks `event.senderFrame.url` origin (`file://.../dist/index.html` or `ELECTRON_START_URL`), enforces `sandbox: true`, `will-navigate` deny, and strict `path` regex (`^\/api\/[a-zA-Z0-9/_-]+$`). |
| **Password Change Races** | In-flight authenticated API request executes concurrently with `POST /api/auth/change-password`. | Password change runs PG `auth_version++` + revokes `auth_sessions` + deletes `user_sess`; any subsequent request fails `401`. Only an already-mid-flight request whose initial `users` read occurred milliseconds before PG commit can finish that single HTTP call (standard DB isolation boundary). |
| **Account Unlinking / Multi-Account Logout** | Removing Account A accidentally logs out Account B on same browser/vault. | Unlinking & single-account `logout` call `REVOKE_BY_SESSION_ID_LUA` + `HDEL mgrp <uid>` strictly for that user; `__Host-app_ag` and Account B's `sess`/`auth_sessions` stay untouched. |
| **Registry (`auth_sessions`) & Redis Disagreement** | Redis flushed, partial write/delete failure, or manual Redis eviction. | Redis is strictly authoritative for auth validity: missing Redis key = `401` (never resurrect from PG!). `users.auth_version` backstops global revocations in PG even if Redis bulk `DEL` partially failed; `GET /api/auth/sessions` reconciles orphaned PG rows lazily. |
| **Credential Leakage in Logs** | Error handlers or middleware log headers/tokens. | Scrub `Authorization`, `Cookie`, `Set-Cookie`, `X-CSRF-Token`, and `/\b(sid|grp)_[A-Za-z0-9_-]+\b/g`; retain existing `sanitizeRedisErrorMessage` and production `500` error suppression in `backend/app.js`. |

### 12.2 Redis Failure Behavior Matrix

| Failure Condition | System Response |
| :--- | :--- |
| **Redis Down / Timeout (`RedisUnavailableError`)** | **Fail closed `503`** across all authenticated routes, `/login`, `/switch-account`, `/logout`, `/accounts`. Zero fallback to JWT or PG-only sessions. |
| **Session Key Missing / Expired / Data Loss (Flush)** | **`401 Unauthorized`**. Web clears `__Host-app_sid`; Electron deletes missing vault entry; users re-authenticate cleanly. |
| **Revocation Redis Error (`logout`, `DELETE /sessions/:id`)** | Return **`503`** without claiming success (except `changePassword`/`resetPassword`/deactivation where PG `auth_version++` still invalidates all tokens immediately while logging cleanup warning). |
| **Throttled Renewal (`TOUCH_SESSION_LUA`) Fails** | Redis failure -> **`503`**. Non-critical PG `last_active_at` update failure -> log warning and allow authenticated request to succeed. |

---

## 13. JWT Migration Strategy `[Proposed Design]`

1. **Pre-Cutover (Compatible with Current JWT Release):** Apply PG migration `0004_auth_sessions_and_version.sql` (`DIRECT_URL`), configure `SESSION_HMAC_SECRET` in Vercel Backend, and verify **Vercel Services Beta spike** (or Edge Middleware fallback) on a preview URL.
2. **Coordinated Web + Backend Cutover:** Deploy opaque-session backend + updated frontend (`VITE_API_URL=/api`, zero `localStorage` tokens, fixed `AccountSwitcherModal.jsx` `handleAddAccount`). Clear legacy `token` cookies cleanly (including `sameSite: 'none', secure: true` cleanup) and wipe legacy `app_token_*` keys from `localStorage`. Users sign in once to establish opaque sessions.
3. **Desktop Alignment:** Ship Electron `safeStorage` + main-process broker + `HashRouter` + `base: "./"` updates before or simultaneously with retiring JWT login responses (no publicly distributed legacy Electron installers assumed without coordinated desktop update notice).
4. **Full Retirement:** Uninstall `jsonwebtoken`, remove `JWT_SECRET` & `JWT_EXPIRES_IN` from `backend/config/env.js` and `.env.example`, replace the dev-only `OTP_HMAC_SECRET` fallback hash seed in `env.js` line 165 (`dev-otp-hmac:${data.JWT_SECRET}`) with an explicit non-JWT dev constant, and preserve **`OTP_HMAC_SECRET`** strictly independent.
5. **Rollback:** If critical issues surface during initial cutover, redeploy the prior frontend + backend commits together (additive `auth_sessions` and `auth_version` schema columns remain safe and ignored); never keep an insecure JWT fallback inside production `authMiddleware`.

---

## 14. Testing Strategy & Phased Implementation Order `[Proposed Design]`

### 14.1 Explicit Test Verification Tiers

1. **Tier A — Unit (`node --test`):** Token syntax regex & `HMAC-SHA256` digests, CSRF derivation (`csrf` & `grp_csrf`), `24h/24h` vs `14d/30d` TTL clamping, `15m` renewal threshold math, Electron IPC `path`/method/sender validator, sanitized `401/403/503` errors.
2. **Tier B — Local Docker Redis + PostgreSQL Integration (`node --test` + `vitest`):**
   - Full lifecycle against `redis:7-alpine`: valid/invalid/expired sessions, `TOUCH_SESSION_LUA`, `ROTATE_SESSION_CREDENTIAL_LUA` (including concurrent switch `'CONFLICT'`), `logout` (`_sid` cleared + `mgrp` preserved for siblings), `logout-all`, `changePassword` & `resetPassword` forcing global `401` (`auth_version++`), admin deactivation/deletion/role change (`auth_version++` + CLI `manageUserRole`), `mgrp` max-5 cap & PII-free verification, arbitrary `targetUserId` rejection (`403`), cross-tab `x-account-id` `409`, 3-layer CSRF (`Origin`/`Sec-Fetch-Site`/`X-CSRF-Token`), Redis outage `503`, Redis `FLUSHDB` `401` + lazy `auth_sessions` reconciliation, and multi-instance `createApp()` consistency.
   - Frontend (`vitest`): `localStorage` zero-token assertion, `BroadcastChannel` sync, and history/RL cache isolation across switches.
3. **Tier C — Mocked Upstash REST Wire Tests:** Local mock HTTP server validating `@upstash/redis` REST `SADD`/`SREM`/`SMEMBERS`/`HSET`/`HGET`/`HDEL`/`HGETALL` and all new Lua `EVAL` calls under `automaticDeserialization: false` + HTTP 500 -> `503`.
4. **Tier D — Electron IPC E2E & Live Cloud Staging Gate:**
   - **Electron:** Verify Linux `basic_text` rejection (no plaintext fallback, memory-only mode), `decryptStringAsync` `shouldReEncrypt` rewrite, `safeStorage` ciphertext-only `auth-vault.json` (`0o600`), restart persistence, `401` vault purge, and renderer XSS isolation.
   - **Live Cloud (Upstash + Neon + Vercel Preview):** Verify Services Beta (or Edge proxy fallback), `__Host-app_sid` cookie flags on browser, `req.ip` accuracy, live Upstash command consumption, and Brevo OTP -> opaque login E2E.

### 14.2 Ordered Implementation Sequence (Phase 4B+)

1. **Deployment Spike (Pre-Code Gate):** Validate Vercel Services Beta (`root vercel.json` for `frontend/` + `backend/`) vs Two-Project Edge Middleware fallback on a preview branch.
2. **Backend Foundations:** `env.js` (`SESSION_HMAC_SECRET`, `SESSION_RENEWAL_INTERVAL_SECONDS`), PG migration `0004_auth_sessions_and_version.sql`, and Redis adapter `Set`/`Hash` extensions.
3. **Session Store, Lua Scripts & Unified Auth:** Implement `sessionStore.js` (Lua creation/rotation/touch/revocation), `authSessionRepository.js`, consolidated `authMiddleware.js` / `adminMiddleware.js` (`ct` binding, CSRF, `auth_version`, `x-account-id`, `req.timezone`), and `/auth/sessions` management endpoints.
4. **Auth Endpoints & Revocation Hooks:** Split `/api/auth/login` (web) and `/api/auth/desktop/login` (Electron non-browser checks), refactor `switchAccount` & `logout` (`clearCookie` parity), and hook `auth_version++` + Redis purge into `userRepository.update`, `changePassword`, `resetPassword`, `adminController`, and `manageUserRole`.
5. **Frontend Web Integration:** Same-origin `VITE_API_URL=/api`, `RequestService` (`X-CSRF-Token` + `x-account-id` + timeouts), `AuthContext` / `MultiAccountContext` (`localStorage` token removal + `BroadcastChannel`), and fix `AccountSwitcherModal` `handleAddAccount`.
6. **Electron 43 Broker & Packaging:** Implement `main.cjs` async `safeStorage` vault (`basic_text` rejected) + pinned `net.fetch` broker + IPC validation + `sandbox: true` + `HashRouter` + `base: "./"`.
7. **JWT Removal & Full Verification:** Remove `jsonwebtoken`, `JWT_SECRET`, `JWT_EXPIRES_IN`; pass Tiers A, B, C, Electron E2E, and Live Upstash/Neon/Vercel Preview verification.

---

## 15. Remaining Unresolved Decisions `[Unresolved Question]`

1. **Vercel Services Beta Spike Result:** Must verify single-project `vercel.json` `services` (`frontend/` + `backend/app.js`) on Hobby/Free tier (including blocking `/api/auth/desktop/*` on the web service or confirming Electron uses a separate backend alias) before choosing Services Beta vs. Two-Project Edge Middleware proxy.
2. **Coordinated Desktop Cutover Timing:** Confirm whether any legacy packaged Electron builds are already in end-user hands before retiring JWT responses from `POST /api/auth/login`.
3. **Upstash Free-Tier Plan Headroom:** Confirm expected launch usage against Section 11's formula and verify `noeviction` configuration once Upstash production tier is provisioned.

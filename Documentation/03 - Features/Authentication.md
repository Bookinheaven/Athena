# Authentication

The platform implements opaque, revocable session authentication backed by **Redis** (`sessionStore.js`) and **PostgreSQL** (`users`, `auth_sessions`), using HMAC-SHA256 verification (`SESSION_HMAC_SECRET`).

---

## Authentication Flow

```mermaid
sequenceDiagram
    autonumber
    actor User as User
    participant FE as Frontend (AuthContext)
    participant API as Backend (/api/auth)
    participant Mail as Brevo Email API
    participant RD as Redis (otpStore / sessionStore)
    participant DB as PostgreSQL (users / auth_sessions)

    Note over User,DB: 1. Registration & OTP Verification
    User->>FE: Fill SignUp (username, email, password, fullName)
    FE->>API: POST /api/auth/register
    API->>API: Hash password (bcrypt), generate 6-digit OTP (HMAC-SHA256)
    API->>DB: Insert unverified user row
    API->>RD: Store hashed OTP (10m TTL)
    API->>Mail: Dispatch verification email
    API-->>FE: 201 Created
    User->>FE: Enter OTP
    FE->>API: POST /api/auth/verify-email (email, otp)
    API->>RD: Atomically consume OTP (CONSUME_OTP_LUA)
    API->>DB: Mark is_email_verified = true
    API-->>FE: 200 OK

    Note over User,DB: 2. Login (Web Cookie or Electron Bearer)
    User->>FE: Enter email & password
    FE->>API: POST /api/auth/login (or /api/auth/desktop/login)
    API->>DB: Find user, verify bcrypt hash, create auth_sessions row
    API->>RD: Store opaque session record & group membership
    API-->>FE: Set-Cookie: __Host-app_sid / app_sid (+ __Host-app_ag / app_ag) & csrfToken
    API-->>FE: 200 OK (user + csrfToken)

    Note over User,DB: 3. Session Verification on Boot
    FE->>API: GET /api/auth/me
    API->>RD: Validate opaque token HMAC + session record
    API-->>FE: 200 OK (user, session, csrfToken)
```

---

## Cookie & Token Security Configuration

- **Web Cookies:** Host-only cookies (`__Host-app_sid` and `__Host-app_ag` in production; `app_sid` and `app_ag` in development) with `httpOnly: true`, `sameSite: "lax"`, `path: "/"`, and `secure: true` in production (`backend/config/sessionCookies.js`).
- **Session Policies (`backend/config/sessionPolicy.js`):**
  - Standard login: `24h` idle TTL and `24h` absolute max lifetime.
  - Remember Me: `14d` idle TTL and `30d` absolute max lifetime.
- **CSRF Defense (`backend/middlewares/csrfMiddleware.js`):** Cookie-authenticated mutations require Fetch Metadata (`Sec-Fetch-Site !== "cross-site"`), allowed `Origin`/`Referer`, and a constant-time verified `X-CSRF-Token` derived from the active session.
- **Desktop Client:** Electron authenticates via `POST /api/auth/desktop/login` (guarded by `requireDesktopNonBrowserLogin`) using `Authorization: Bearer <opaqueToken>`.

---

## Multi-Account Management

- Linked browser accounts are tracked server-side in a Redis session group (`__Host-app_ag` / `app_ag`, max `5` accounts per browser session group).
- Switching (`POST /api/auth/switch-account`) or unlinking (`POST /api/auth/accounts/:userId/remove`) requires `groupCsrfProtection` and updates the active account pointer on the server while `AuthContext` runs `clearUserTransientState()` and re-initializes per-user UI stores (see [[Multi Account Isolation]]).

---

## Password Reset & Revocation Workflow

1. **Request:** `POST /api/auth/request-password-reset` enforces a uniform 60-second Redis cooldown, stores a 10-minute HMAC-SHA256 OTP in Redis (`reset` namespace), and emails it via Brevo.
2. **Execution:** `POST /api/auth/reset-password` atomically consumes the OTP, hashes the new password with Bcrypt, updates `users.password_hash`, increments `users.auth_version`, and revokes active `auth_sessions` in PostgreSQL and Redis.
3. **Password Change & Logout-All:** `POST /api/auth/change-password` and `POST /api/auth/logout-all` similarly increment `auth_version` and revoke sessions across devices.

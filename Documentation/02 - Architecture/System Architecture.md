# System Architecture

The platform is built as a modular client-server workspace architecture supporting both a **Browser SPA** and a **Native Electron Desktop Shell** communicating over HTTP REST APIs with a **PostgreSQL 17** primary database and **Redis** session/rate-limit store.

---

## Macro Topology

```mermaid
graph TD
    subgraph Clients
        Web[React 19 Web App / Vite 7]
        Desktop[Electron 43 Desktop App]
    end

    subgraph "Backend API (Express 5.1)"
        API[Controllers / Middleware / Validation]
        Auth[SessionAuth, CSRF & Rate Limit]
        Engine[Services & Deterministic Intelligence]
        Repo[Repositories / Drizzle ORM]
    end

    subgraph Persistence
        PG[(PostgreSQL 17)]
        RD[(Redis / Upstash)]
        Mail[Brevo Email API]
    end

    Web -->|Cookie + X-CSRF-Token| API
    Desktop -->|Authorization: Bearer| API
    API --> Auth
    Auth --> RD
    API --> Engine
    Engine --> Repo
    Repo --> PG
    API --> Mail
```

---

## Core Technology Stack

### Frontend
- **Runtime:** React 19, Vite 7, React Router DOM 7
- **Desktop Wrapper:** Electron 43 (`electron/main.cjs`, built via `electron-builder`)
- **State Hierarchy:**
  - `AuthContext` (`session_v2` opaque session metadata in-memory, `/api/auth/me`, multi-account switching)
  - `FocusContext` (`useFocusRuntime` + pure `focusReducer` + `WallClockTimer` + `PersistenceQueue`)
  - `ThemeContext` (14 CSS variable themes with zero-FOUC boot injection + PostgreSQL profile sync)
  - `PlannerStore` & `UIStore` (Zustand stores for planner modals and user-scoped sidebar state)
- **Styling:** Tailwind CSS v4, shadcn/ui, `@base-ui/react`, Framer Motion, Lucide React
- **Rich Text:** Tiptap Editor (`@tiptap/react`)

### Backend
- **Framework:** Node.js (ES modules), Express 5.1 (`backend/app.js` for serverless/app export; `backend/server.js` for local HTTP startup)
- **Database:** PostgreSQL 17 with Drizzle ORM (`drizzle-orm/node-postgres`, 20 tables across `backend/db/schema/`) and `pg` connection pooling (`getPgPool()` for explicit transactions)
- **Redis Store:** `node-redis` in local development (`REDIS_URL`), `@upstash/redis` + `@upstash/ratelimit` in production (`UPSTASH_REDIS_REST_URL`)
- **Validation & Security:** Zod (`config/env.js`), `express-validator` (`middlewares/validation.js`), Redis sliding-window rate limiters, Fetch Metadata + Origin + session-bound `X-CSRF-Token` validation, Bcrypt password hashing
- **Communications:** Brevo Transactional Email API (`@getbrevo/brevo`)

---

## Architectural Boundaries

1. **Client-Server Decoupling:**
   - Frontend executes optimistic UI updates and drift-free focus timing locally (`WallClockTimer`), serialized through `PersistenceQueue`.
   - Backend is the single source of truth for canonical product dates (`YYYY-MM-DD` in user timezone), streaks, task occurrences, daily focus targets, session validation, and opaque session revocation.
2. **Opaque Session Security & CSRF:**
   - Web clients authenticate via host-only `HttpOnly; SameSite=Lax` opaque session cookies (`__Host-app_sid` in production, `app_sid` in development) plus group cookies (`__Host-app_ag` / `app_ag`), paired with deterministic session-bound `X-CSRF-Token` headers.
   - Electron clients authenticate via `POST /api/auth/desktop/login` using `Authorization: Bearer <token>` tokens.
   - Server processes verify opaque tokens with HMAC-SHA256 (`SESSION_HMAC_SECRET`) against Redis (`sessionStore.js`) and PostgreSQL `auth_sessions` metadata. There is no JWT authentication and no Socket.IO/WebSocket server.
3. **Production Deterministic Intelligence vs. Experimental Prototypes:**
   - **Production (`dev` branch):** Deterministic statistical/rule engines in `backend/utils/` (`targetEngine.js`, `shadowTargetEngine.js`, `capacityEngine.js`, `taskFrictionEngine.js`, `generateInsights.js`).
   - **Experimental / Unmerged:** Python FastAPI Q-learning and local LLM scheduling prototypes exist only on separate unmerged branches (`origin/feature/ai`, `research/ai-model-v2`) and are not part of the active runtime.

<div align="center">

# Athena

**A calm, behavioral focus, planning, and deep-work platform for Web and Desktop.**

[![React](https://img.shields.io/badge/React-19-18181b?style=flat-square&logo=react&logoColor=61DAFB&labelColor=09090b)](https://react.dev)
[![Vite](https://img.shields.io/badge/Vite-7-18181b?style=flat-square&logo=vite&logoColor=BD34FE&labelColor=09090b)](https://vite.dev)
[![Electron](https://img.shields.io/badge/Electron-43-18181b?style=flat-square&logo=electron&logoColor=9FEAF9&labelColor=09090b)](https://www.electronjs.org)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind%20CSS-v4-18181b?style=flat-square&logo=tailwindcss&logoColor=38BDF8&labelColor=09090b)](https://tailwindcss.com)
[![Node.js](https://img.shields.io/badge/Node.js-Express%205.1-18181b?style=flat-square&logo=nodedotjs&logoColor=5FA04E&labelColor=09090b)](https://expressjs.com)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17-18181b?style=flat-square&logo=postgresql&logoColor=4169E1&labelColor=09090b)](https://www.postgresql.org)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle-ORM-18181b?style=flat-square&logo=drizzle&logoColor=C5F74F&labelColor=09090b)](https://orm.drizzle.team)
[![Redis](https://img.shields.io/badge/Redis-7%20%7C%20Upstash-18181b?style=flat-square&logo=redis&logoColor=FF4438&labelColor=09090b)](https://redis.io)
[![Security](https://img.shields.io/badge/Auth-Opaque%20Sessions%20%2B%20CSRF-18181b?style=flat-square&logo=owasp&logoColor=F59E0B&labelColor=09090b)](#security--data-ownership)
[![License](https://img.shields.io/badge/License-MIT-18181b?style=flat-square&logo=opensourceinitiative&logoColor=22C55E&labelColor=09090b)](#license)

[Features](#key-features) • [Screenshots](#screenshots) • [Architecture](#architecture) • [Getting Started](#getting-started) • [Testing](#testing) • [Documentation](#documentation)

</div>

---

Athena connects daily planning, time-blocking, recurring routines, drift-corrected focus sessions, and honest historical review in one unified workspace. Instead of gamified streaks or intrusive chatbots, it relies on **deterministic, explainable intelligence** grounded in persisted execution telemetry.

Available as a **native Electron desktop app** and a **modern React web app**, backed by **Express 5**, **PostgreSQL 17**, and **Redis 7**.

---

## Screenshots

| **Today Dashboard** | **Focus Workspace & Timer** |
| :---: | :---: |
| ![Today Dashboard](Documentation/images/home.png) | ![Focus Workspace](Documentation/images/timer.png) |

| **Interactive Day Planner** | **History & Session Audit** |
| :---: | :---: |
| ![Daily Planner](Documentation/images/planner.png) | ![Session History](Documentation/images/history.png) |

| **Workspace Theme Engine (14 Themes)** | **Profile & Account Security** |
| :---: | :---: |
| ![Themes](Documentation/images/themes.png) | ![Profile & Security](Documentation/images/profile.png) |

| **Settings & Focus Preferences** | **Tasks Inspector & Hierarchy** |
| :---: | :---: |
| ![Settings](Documentation/images/settings.png) | ![Tasks Inspector](Documentation/images/planner-1.png) |

<details>
<summary><b>View more Planner & Timeline screenshots</b></summary>

| **Backlog Inbox & Task Allocation** | **Schedule Block Configuration** |
| :---: | :---: |
| ![Planner Backlog](Documentation/images/planner-2.png) | ![Schedule Blocks](Documentation/images/planner-3.png) |

| **Execution Timeline Alignment** |
| :---: |
| ![Planner Execution](Documentation/images/planner-4.png) |

</details>

---

## Key Features

### Today Dashboard
- **Day at a Glance & Next Action:** Prioritizes the next incomplete task with inline **Start Focus** and **Mark Done** actions, active-first grouping with collapsible completed items, and hierarchy-aware completion confirmations.
- **Daily Closeout:** End-of-day rollover modal to carry over, defer, complete, or cancel remaining commitments.
- **Compact Adaptive Target Callout:** Inline daily focus target recommendation (`±5m`) with quick presets, custom steppers, and server-persisted accept/dismiss telemetry.

### Planner, Tasks, Goals & Timeline
- **Six URL-Synced Tabs:** `Today`, `Timeline`, `Tasks`, `Routines`, `Goals`, and `Notes` with per-tab scroll preservation and confirmation guards before permanent deletions.
- **Single-Level Task Hierarchy:** Database-enforced parent/subtask hierarchy (`trg_tasks_single_level_hierarchy`) with estimate rollups, idempotent subtask breakdown (`Idempotency-Key`), and goal progress synchronization.
- **Contextual Timeline Scheduling:** Click any empty slot to assign an existing task, create a new task, or place a schedule block with collision clamping and pointer-event resizing (single-commit persistence on release).
- **Capacity & Friction Advisories:** Warns when scheduled work exceeds 130% of the 14-day rolling median focus capacity ($C_{14}$) and flags unfinished tasks with repeated deferrals (`≥ 3` reschedules, `< 10m` focus).

### Recurring Routines
- **Multi-Step Routines:** Daily or selected-weekday routines with ordered, timed steps and strict start-date boundaries.
- **Step-Level Focus Integration:** Launch Focus sessions directly from a routine step; post-session review updates step and occurrence completion atomically and unifies routine/task streak tracking.

### Focus Workspaces & Execution Engine
- **Drift-Corrected Timing:** Authoritative wall-clock countdown synchronized on `visibilitychange`, `focus`, and `pageshow` without continuous `requestAnimationFrame` polling. Timer re-renders stay isolated from sibling panels.
- **Three Workspace Modes (Fullscreen-Safe):**
  - **Standard:** Balanced timer, task card, transport controls, and collapsible drawers.
  - **Zen:** Distraction-free countdown centered on the active task.
  - **Custom Builder:** Registry-driven multi-instance workspace (`Checklist` / `Notes` up to 4 instances; `Timer` / `Metrics` up to 2 instances sharing one timer channel; single-instance blocks for `Task`, `Controls`, `Progress`, `Distractions`, `Quotes`) with RAF-coalesced drag/resize snapping and normalized horizontal anchors across fullscreen and restored window widths.
- **Account-Scoped Cloud Persistence:** Custom layouts persist to PostgreSQL (`user_workspace_layouts`) with Zod validation, optimistic revision concurrency (`409` conflict resolution dialog), local boot cache, and offline dirty recovery.
- **4 Clock Themes & Per-Instance Config:** `Classic`, `Digital`, `Minimal`, and `Segmented` faces (showing `Done` on completion), a visual `ClockThemePicker`, live timer customization studio, and fullscreen-safe `WidgetConfigDialog`.
- **Reliability & Cues:** Sequential `PersistenceQueue` with crash/reload recovery, autoplay-safe transition sounds (`/focus_ended.wav`, `/break_ended.wav`), permission-aware notifications, pause-reason reconciliation, and reflection review.

### History V2
- **Canonical `YYYY-MM-DD` Calendar:** Monday-first grid free of browser timezone shifts, with keyboard navigation and distinct future-day empty states.
- **Resilient Partial-Error Handling:** Independent per-resource caches and retry actions for task occurrences, routine occurrences, session history, and monthly KPIs.
- **Integrated Journal Breakdown:** Displays `Routine Outcomes` alongside `Planned Tasks` and expandable `Focus Sessions` with actual vs. planned durations, pause reasons, and reflection notes.

### Deterministic Adaptive Intelligence
- **Adaptive Daily Target Engine (`targetEngine.js`):** 7-day rolling window (`≥ 5` active days) proposing bounded `±5m` adjustments within `[minTargetMinutes, maxTargetMinutes]` with cooldown backoff (`3d` / `7d`) and server-persisted opt-in/out.
- **Counterfactual Shadow Telemetry (`shadowTargetEngine.js`):** Evaluates candidate policies silently in `adaptive_shadow_recommendations` without mutating user targets or UI.
- **Capacity & Task Friction Engines (`capacityEngine.js`, `taskFrictionEngine.js`):** Rolling $C_{14}$ overload alerts and repeated-deferral diagnostics with persistent snooze/dismiss suppression (`behavioral_advisories`).

### Rich Notes, Themes, Admin & Desktop Shell
- **TipTap Rich-Text Notes:** Formatting, checklists, code blocks, embedded images, task/goal linking (protected by composite ownership FKs), and autosave-safe deletions.
- **14 Themes (13 CSS + System Default):** Pre-paint initialization (zero FOUC), `color-scheme` support, semantic tokens across auth screens and Electron titlebar, and `prefers-reduced-motion` support.
- **Admin Console & Live Presence:** Full-width themed dashboard with user CRUD, device revocation, session outcome metrics, synthetic dev dataset generator, and Redis-backed live sign-in activity (`working`, `online`, `idle`, `offline`).
- **Electron Desktop & Multi-Account Switching:** Unified `40px` draggable top bar with integrated window controls, smooth collapsible sidebar, global `⌘K` command palette, and instant multi-account switching with strict transient cache isolation.

---

## Architecture

### System Architecture

```mermaid
flowchart TB
    subgraph Clients["Clients"]
        Web["React 19 Web App\n(Vite 7 · Tailwind v4 · Zustand)"]
        Desktop["Electron 43 Desktop\n(Sandboxed Renderer · IPC Auth Broker)"]
    end

    subgraph API["Express 5 API (Node.js ESM)"]
        MW["Middleware Layer\nCORS · Helmet-style Headers · Rate Limiters\nOpaque Session Auth · CSRF · x-account-id Guard"]
        Ctrl["Controllers\n(Validation · Safe Error Mapping)"]
        Svc["Domain Services\n(Task · Goal · Routine · Schedule\nSession · Streak · Notes · Workspace · Presence)"]
        Det["Deterministic Engines\n(targetEngine · shadowTargetEngine\ncapacityEngine · taskFrictionEngine\nadvisorySuppression · generateInsights)"]
        Repo["Drizzle Repositories\n(Strict user_id Scoping · Row Locking)"]
    end

    subgraph Data["Managed Data & Services"]
        PG[("PostgreSQL 17\n23 Tables · Migrations 0000–0011\nComposite Ownership FKs")]
        Redis[("Redis 7 / Upstash\nOpaque Sessions · OTPs\nLua Rate Limits · Live Presence")]
        Brevo["Brevo Email API\n(Verification & Reset OTPs)"]
    end

    Web -->|"HTTPS + HttpOnly Cookie + X-CSRF-Token"| MW
    Desktop -->|"IPC Broker → Authorization: Bearer"| MW
    MW --> Ctrl --> Svc
    Svc --> Det
    Svc --> Repo
    Repo --> PG
    MW --> Redis
    Svc --> Redis
    Svc --> Brevo
```

### Daily Execution & Adaptive Loop

```mermaid
flowchart LR
    Plan["Plan\n(Tasks · Goals · Routines)"] --> Sched["Schedule\n(Timeline Blocks · C₁₄ Capacity Check)"]
    Sched --> Focus["Focus Runtime\n(WallClockTimer · PersistenceQueue)"]
    Focus --> Review["Session Review\n(Outcomes · Mood · Focus · Distractions)"]
    Review --> Stats["Streaks & Daily Stats\n(Incremental Replay · Freeze Balance)"]
    Stats --> Adapt["Deterministic Adaptation\n(±5m Target · Friction · Overload Alerts)"]
    Adapt -.->|"User-Confirmed Only"| Plan
```

### Authentication & Multi-Account Flow

```mermaid
sequenceDiagram
    participant C as Client (Web / Electron)
    participant A as Express Auth Middleware
    participant R as Redis (Session Store)
    participant P as PostgreSQL (auth_sessions)

    C->>A: Request (Cookie __Host-app_sid or Bearer token + x-account-id)
    A->>R: Lookup HMAC-SHA256(token)
    R-->>A: Session record { userId, authVersion, clientType }
    A->>A: Verify user.isActive, authVersion match, x-account-id match
    alt Unsafe Web Request (POST/PUT/PATCH/DELETE)
        A->>A: Verify Sec-Fetch-Site, Origin allowlist & constant-time X-CSRF-Token
    end
    A-->>C: Authorized (req.user, req.timezone) or 401 / 403 / 409
    Note over R,P: PostgreSQL tracks active device metadata for revocation & audit
```

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, Vite 7, Tailwind CSS v4, `@base-ui/react`, shadcn/ui, Framer Motion, Lucide Icons, Zustand, React Router 7, TipTap 3 |
| **Desktop** | Electron 43, Electron Builder, sandboxed IPC auth broker (`contextIsolation: true`) |
| **Backend** | Node.js (ESM), Express 5.1, `zod` v4, `express-validator`, `bcryptjs`, `@getbrevo/brevo` |
| **Database** | PostgreSQL 17, Drizzle ORM (`0.45.3`), Drizzle Kit migrations (`0000`–`0011`, 23 tables) |
| **Cache & Limits** | Redis 7 (`node-redis` locally), `@upstash/redis` + `@upstash/ratelimit` in production |
| **Testing** | Node.js native test runner (`node --test`, real scratch PostgreSQL + Redis), Vitest (`vitest run`) |

---

## Project Structure

```text
Athena/
├── backend/
│   ├── config/              # Env validation, session policy, workspace contract
│   ├── controllers/         # HTTP handlers & safe error mapping
│   ├── db/
│   │   ├── migrations/      # Sequential Drizzle SQL migrations (0000–0011)
│   │   └── schema/          # 23 PostgreSQL table definitions
│   ├── infrastructure/
│   │   ├── redis/           # Redis/Upstash clients, session store, OTP store, rate limiters
│   │   └── security/        # HMAC session crypto & credential redaction
│   ├── middlewares/         # appSessionAuth, CSRF, admin guard, validation
│   ├── repositories/        # User-scoped Drizzle repositories
│   ├── routes/              # Express 5 route modules (/api/*)
│   ├── services/            # Business logic & transactional workflows
│   ├── tests/               # 29 backend unit & PostgreSQL/Redis integration suites
│   └── utils/               # Adaptive, capacity, friction, hygiene & insight engines
├── frontend/
│   ├── electron/            # Main process, preload bridge, IPC auth broker
│   ├── public/              # App icon & transition audio cues (focus_ended.wav, break_ended.wav)
│   ├── services/            # RequestService & domain API clients
│   └── src/
│       ├── components/      # Shell, CommandPalette, Topbar, Sidebar, shadcn/ui primitives
│       ├── contexts/        # Auth, MultiAccount, Theme contexts
│       ├── features/        # today, planner, focus, history, settings, profile, admin, insights
│       ├── pages/           # Lazy-loaded route pages
│       ├── stores/          # Zustand stores (uiStore, plannerStore)
│       └── styles/themes/   # 13 CSS theme definitions + System Default
├── docs/architecture/       # Deployment & session authentication specifications
├── Documentation/           # Product, architecture, feature, security, testing & AI audit vault
└── docker-compose.yml       # Local PostgreSQL 17 (port 5433) + Redis 7 (port 6379)
```

---

## Security & Data Ownership

- **Opaque Sessions (Zero JWTs):** 256-bit random tokens hashed with HMAC-SHA256 before Redis storage; `HttpOnly`, `SameSite=Lax` host-only cookies on web and `Authorization: Bearer` on Electron (browser-origin headers rejected on `/api/auth/desktop`).
- **CSRF & Account Isolation:** Constant-time double-submit `X-CSRF-Token`, `Sec-Fetch-Site` + `ALLOWED_ORIGINS` verification, and `x-account-id` mismatch detection (`409 ACCOUNT_CONTEXT_MISMATCH`).
- **Database-Enforced Ownership:** Composite `(id, user_id)` foreign keys prevent cross-user links across task hierarchies (`fk_tasks_parent_owner`), breakdown idempotency (`fk_task_breakdown_parent_owner`), behavioral advisories (`fk_behavioral_adv_task_owner`), and notes (`fk_notes_goal_owner`, `fk_notes_task_owner` using column-level `ON DELETE SET NULL`).
- **Strict Repository Contracts:** Explicit `(userId, entityId)` scoping across task occurrences, routine occurrences, notes, and session schedule blocks prevents IDOR and status probing.
- **Distributed Rate Limiting:** Fail-closed Redis sliding-window limiters on auth, session-heavy, insights, and admin routes.

---

## Getting Started

### Prerequisites
- **Node.js** `20+`
- **Docker & Docker Compose** (recommended for local PostgreSQL 17 + Redis 7), or standalone PostgreSQL 15+ and Redis 7

### 1. Clone & Start Infrastructure
```bash
git clone https://github.com/Bookinheaven/Athena.git
cd Athena
docker compose up -d
```

### 2. Configure & Start Backend
```bash
cd backend
npm install
cp .env.example .env
```

Key environment variables in `backend/.env` (defaults match `docker-compose.yml`):
```env
PORT=5000
DATABASE_URL=postgresql://postgres:postgres@localhost:5433/app_dev
REDIS_URL=redis://127.0.0.1:6379
CLIENT_URL=http://localhost:5173
OTP_HMAC_SECRET=<32-byte-base64url-secret>
SESSION_HMAC_SECRET=<distinct-32-byte-base64url-secret>
BREVO_API_KEY=<your-brevo-key>
BREVO_SENDER_EMAIL=noreply@yourdomain.com
```
> In `development`, omitted HMAC secrets fall back to ephemeral per-process values. Distinct 43-character `base64url` secrets are required in `production`.

Run migrations and start the API:
```bash
npm run db:migrate
npm run dev
```

### 3. Start Frontend (Web or Electron Desktop)
In a second terminal:
```bash
cd frontend
npm install
npm run dev          # Web app → http://localhost:5173
```
Or launch the native Electron desktop shell:
```bash
npm run dev:desktop
```

---

## Testing

```bash
# Backend: schema check + unit & real PostgreSQL/Redis integration tests (29 suites)
cd backend
npm run db:check
npm test

# Frontend: Vitest suite (55 test files) + production Vite build
cd frontend
npm test -- --run
npm run build
```

See [Testing Documentation](Documentation/05%20-%20Engineering/Testing.md) for a full breakdown of suites.

---

## Documentation

- [Documentation Index (MOC)](Documentation/00%20-%20Platform%20MOC.md)
- [Frontend Architecture](Documentation/02%20-%20Architecture/Frontend%20Architecture.md) & [Backend Architecture](Documentation/02%20-%20Architecture/Backend%20Architecture.md)
- [Data Model](Documentation/02%20-%20Architecture/Data%20Model.md) & [API Architecture](Documentation/02%20-%20Architecture/API%20Architecture.md)
- [Security](Documentation/05%20-%20Engineering/Security.md) & [Session Authentication Design](docs/architecture/session-authentication-design.md)
- [Deployment Configuration](docs/architecture/deployment-configuration.md)
- [Adaptive Intelligence Architecture](Documentation/02%20-%20Architecture/Adaptive%20Intelligence%20Architecture.md)
- [AI Product & Architecture Audit](Documentation/AI/AI_PRODUCT_AND_ARCHITECTURE_AUDIT.md)
- [Roadmap](Documentation/06%20-%20Roadmap/Roadmap.md) & [Testing](Documentation/05%20-%20Engineering/Testing.md)

---

## License

This project is licensed under the **MIT License**.

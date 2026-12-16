# Focus Productivity Platform

![React](https://img.shields.io/badge/React-19-blue?logo=react)
![Vite](https://img.shields.io/badge/Vite-7-yellow?logo=vite)
![Electron](https://img.shields.io/badge/Electron-43-9cf?logo=electron)
![Tailwind](https://img.shields.io/badge/TailwindCSS-v4-38bdf8?logo=tailwindcss)
![shadcn/ui](https://img.shields.io/badge/shadcn%2Fui-Components-black?logo=shadcnui)
![Node.js](https://img.shields.io/badge/Node.js-Express%205-green?logo=node.js)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-17%20%7C%20Drizzle%20ORM-336791?logo=postgresql)
![Redis](https://img.shields.io/badge/Redis-Sessions%20%26%20Rate%20Limit-dc382d?logo=redis)
![Auth](https://img.shields.io/badge/Auth-Opaque%20Sessions%20%2B%20CSRF-orange)
![License](https://img.shields.io/badge/License-MIT-lightgrey)

The platform is an advanced **focus, planning, and behavioral productivity platform** designed to understand how people actually work — moving beyond basic timers to track real execution, schedule alignment, and sustainable cognitive habits.

Available both as a **Native Desktop Application** (built with Electron) and a **Modern Web Application**, it bridges daily planning with real-time execution, recurring routines, historical telemetry, and adaptive intelligence.

---

## Screenshots

| **Today Dashboard** | **Focus Workspace & Timer** |
| :---: | :---: |
| ![Today Dashboard](Documentation/images/home.png) | ![Focus Workspace](Documentation/images/timer.png) |

| **Interactive Day Planner** | **History & Session Audit** |
| :---: | :---: |
| ![Daily Planner](Documentation/images/planner.png) | ![Session History](Documentation/images/history.png) |

| **Workspace Theme Engine** | **Profile & Habit Streaks** |
| :---: | :---: |
| ![Themes](Documentation/images/themes.png) | ![Profile & Streaks](Documentation/images/profile.png) |

| **Settings & Preferences** | **Planner Multi-View Triage** |
| :---: | :---: |
| ![Settings](Documentation/images/settings.png) | ![Planner Timeline Detail](Documentation/images/planner-1.png) |

<details>
<summary> <b>View More Planner Workflows (Timeline, Backlog & Schedule Blocks)</b></summary>

| **Backlog Inbox & Task Allocation** | **Schedule Block Configuration** |
| :---: | :---: |
| ![Planner Backlog](Documentation/images/planner-2.png) | ![Schedule Blocks](Documentation/images/planner-3.png) |

| **Execution Timeline Alignment** |
| :---: |
| ![Planner Execution](Documentation/images/planner-4.png) |

</details>

---

## Key Features

### 1. Recurring Routines V1 & Step-Level Execution
* **Structured Multi-Step Routines:** Define recurring routines (e.g., Morning Kickoff, Deep Work Prep, Evening Wind Down) composed of ordered, timed steps.
* **Flexible Recurrence Scheduling:** Schedule routines daily, on weekdays, or on specific days of the week with strict start-date boundaries.
* **Direct Step-Level Focus Launch:** Launch a dedicated Focus session directly from any individual routine step on the Today dashboard with full context tracking (`routineOccurrenceId` & `routineStepOccurrenceId`).
* **Planner Timeline Integration:** Schedule routine occurrences directly into the Planner timeline alongside tasks with collision avoidance, duration adjustments, and drag-and-drop support.
* **Routine-Aware Session Review:** Post-session review automatically updates step progress atomically (`pending` → `in_progress` → `completed`), handles skips/unskips, and evaluates overall routine completion.
* **Unified Commitment Tracking:** Daily streaks and evaluation models cleanly combine task commitments and routine commitments with denominator safety on skipped routines.

### 2. Focus Workspaces & Execution Engine
* **Pure Drift-Free Clock (`WallClockTimer`):** Hardware-accurate wall clock timing that eliminates background tab throttling and frame loss.
* **Three Workspace Modes:**
  * **Standard Workspace:** Full ambient control, segment indicators, and task context.
  * **Zen Workspace:** Zero-distraction minimalist mode focusing purely on the work in front of you.
  * **Custom Workspace:** Configurable layout tailored to personal preferences.
* **Ambient Soundscapes:** Integrated audio environments (Rain, White Noise, Cafe, Forest) to maintain flow state.
* **Distraction Logging & Pause Accounting:** Log interruptions on the fly with categorized reasons to build awareness of focus leaks.
* **Session Continuity & Recovery:** Seamlessly recover active sessions across browser tabs, reloads, or different devices.
* **Empathetic Session Review:** Post-session reflections capturing mood ratings, focus depth, and qualitative notes.

### 3. Interactive Planner & Timeline
* **Time-Blocked Scheduling:** Drag-and-drop schedule blocks onto a visual day timeline with collision detection and duration snapping.
* **Task & Schedule Binding:** Schedule blocks maintain immutable snapshots of linked tasks or routines (`snapshotTaskTitle`, priority, and planned duration).
* **Backlog Triage & Prioritization:** Easily categorize incoming work into Priority tiers (P1 to P4), estimate durations, and allocate to specific calendar dates.
* **Strategic Goals:** Group related tasks into high-level Goal containers with target milestones and progress tracking.

### 4. History V2 & Journal Records
* **Deterministic Calendar Grid:** Monday-first calendar operating on canonical product dates (`YYYY-MM-DD`) without browser timezone boundary shifts.
* **Day State Evaluation:** Automatically classifies days into **All done** (green), **Partial** (amber), **Missed** (rose), or **Neutral** (rest days) based on planned vs. executed work.
* **Interactive Day Tooltips & Ambient Tints:** Visual status indicators with hover tooltips detailing completed tasks, routines, and focus minutes.
* **Monthly Overview KPI Banner:** Live aggregate statistics tracking total focus time, tasks completed, sessions executed, and active days.
* **Human-Centric Session Breakdown:** Clean, readable format displaying actual vs. planned duration, interval counts, pause records, and qualitative reflection notes without developer jargon or raw timestamps.
* **Zero-Jitter In-Memory Caching:** Built-in client-side request deduplication and debounce mechanisms that prevent 429/4xx retry storms during fast date navigation.
* **Compact Pagination:** Clean 5-item pagination without awkward inner scrollbars.

### 5. Adaptive Intelligence & Capacity Engines
* **Adaptive Daily Focus Target Engine:** Analyzes a rolling 7-day window (`TARGET_WINDOW_DAYS = 7`, requiring at least 5 active days) to suggest calibrated daily focus target adjustments (`+5m` or `-5m`, clamped to `[minTargetMinutes, maxTargetMinutes]`) while recording shadow candidate evaluations (`adaptive_shadow_recommendations`).
* **Capacity & Overload Engine:** Computes a 14-day rolling median focus capacity ($C_{14}$) and warns when scheduled work exceeds 130% (`OVERLOAD_THRESHOLD = 1.30`) of typical capacity.
* **Task Friction Detection:** Identifies unfinished tasks with repeated deferrals (`>= 3` reschedules and `< 10m` focus invested) via `GET /api/task/:id/friction`.
* **Audit & Simulation Suite:** Built-in developer dataset generator and validation suite for historical telemetry consistency checks.

### 6. Streaks & Habit Resilience
* **Meaningful Streak Tracking:** Evaluates streaks against daily focus targets and behavior metrics rather than mere binary logins.
* **Freeze Credit Protection:** Automatically uses freeze balances on designated rest days or off-days to preserve hard-earned momentum.
* **Risk Detection:** Alerts users when streaks are at risk so they can take action before losing momentum.

### 7. 14 Curated Workspace Themes
* **Standard Collection:**
  * *System Default* (Adaptive split preview syncing with OS light/dark mode)
  * *Light Mode* (Clean slate aesthetic)
  * *Vercel Monochrome* (High-contrast stark developer dark mode)
  * *Obsidian Dark* (Deep carbon background with vibrant violet accents)
* **Pro Collection:**
  * *Midnight Cyber* (Electric cyan & deep blue)
  * *Cyberpunk Neon* (Futuristic synthwave magenta)
  * *Nordic Frost* (Arctic slate with teal accents)
  * *Emerald Forest* (Pine canopy with emerald glow)
  * *Sunset Rose* (Warm maroon with rose gold)
  * *Solarized Amber* (Warm charcoal with golden amber)
  * *Dracula Velvet* (Vampire violet with lavender glow)
  * *Monokai Matrix* (Forest charcoal with neon lime)
  * *Galactic Amethyst* (Cosmic ultramarine with vivid purple)
  * *Mocha Espresso* (Roasted dark brown with caramel highlights)
* **Instant Switching:** Zero-FOUC (Flash of Unstyled Content) styling with real-time CSS variable injection and user-scoped account persistence.

### 8. Rich Notes & Scratchpad
* **Tiptap Rich-Text Editor:** Interactive editing with task checklists, blockquotes, code blocks, and embedded images.
* **Contextual Linking:** Link notes directly to tasks, goals, or individual focus sessions.
* **Focus Scratchpad:** Jot down thoughts during a focus session without breaking concentration.

### 9. Desktop Native & Multi-Account Switcher
* **Electron Desktop Application:** Native desktop performance, window controls, and OS tray support.
* **Multi-Account Switching:** Instantly switch between personal, work, and student profiles without logging out.
* **Global Command Palette:** Keyboard-driven navigation (⌘K / Ctrl+K) for rapid action execution.

---

# Architecture & Tech Stack

The platform follows a strictly layered, decoupled architecture ensuring security, testability, and deterministic data flow.

![Platform Architecture](Documentation/images/architecture.png)

### Frontend
* **Core:** React 19, Vite 7
* **Desktop Shell:** Electron 43 with Electron Builder
* **UI Components:** shadcn/ui, `@base-ui/react`
* **Styling & Animation:** Tailwind CSS v4, Framer Motion, Lucide Icons
* **State Management:** Zustand, React Context API
* **Rich Editing:** Tiptap Editor

### Backend
* **Runtime:** Node.js (ES modules), Express 5.1 (`Controller → Service → Repository` layers)
* **Database & ORM:** PostgreSQL 17, Drizzle ORM (`drizzle-orm`, `drizzle-kit`)
* **Cache, Sessions & Rate Limiting:** Redis 7 (`node-redis` in local dev, `@upstash/redis` + `@upstash/ratelimit` in serverless production)
* **Authentication & Security:** Opaque Redis-backed sessions with HMAC-SHA256 verification (`HttpOnly` web cookies + desktop Bearer tokens), PostgreSQL `auth_sessions` registry, double-submit CSRF protection, Bcrypt password hashing
* **Communications:** Brevo Email API (`@getbrevo/brevo`)
* **Validation:** Zod, Express Validator

---

## Getting Started

### Prerequisites
* **Node.js:** v20+ recommended
* **Docker & Docker Compose** (recommended for local PostgreSQL 17 + Redis 7), or standalone PostgreSQL 15+ and Redis 7 instances

### 1. Clone Repository & Start Infrastructure
```bash
git clone https://github.com/Bookinheaven/Athena.git
cd Athena
docker compose up -d
```

### 2. Backend Setup
```bash
cd backend
npm install
cp .env.example .env
```

Update `backend/.env` as needed (defaults align with `docker-compose.yml` on PostgreSQL port `5433` and Redis port `6379`):
```env
PORT=5000
DATABASE_URL=postgresql://postgres:postgres@localhost:5433/app_dev
REDIS_URL=redis://127.0.0.1:6379
OTP_HMAC_SECRET=<32-byte-base64url-secret>
SESSION_HMAC_SECRET=<distinct-32-byte-base64url-secret>
CLIENT_URL=http://localhost:5173
BREVO_API_KEY=your_brevo_key_here
BREVO_SENDER_EMAIL=noreply@yourdomain.com
```
*(In `development`, omitted HMAC secrets fall back to ephemeral process secrets; distinct 43-char `base64url` secrets are strictly required in `production`.)*

Apply database migrations:
```bash
npm run db:migrate
```

Start the backend server:
```bash
npm run dev
```

### 3. Frontend Setup
In a new terminal:
```bash
cd frontend
npm install
```

Start the web application:
```bash
npm run dev
```

Or start the desktop Electron application:
```bash
npm run dev:desktop
```

---

## 📄 License
This project is licensed under the **MIT License**.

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

### 1. Today Dashboard & Daily Loop
* **Day at a Glance & Next Action:** Surfaces the next incomplete priority with inline **Start Focus** and **Mark Done** actions, active-first task grouping with collapsible completed items, and hierarchical parent/subtask confirmation.
* **Daily Closeout & Wrap Up:** End-of-day review modal to carry over, defer, or complete remaining planned commitments.
* **Compact Adaptive Recommendations:** Inline expandable daily target adjustments with quick presets and custom steppers.

### 2. Recurring Routines & Step-Level Execution
* **Structured Multi-Step Routines:** Define recurring routines (e.g., Morning Kickoff, Deep Work Prep, Evening Wind Down) composed of ordered, timed steps with stable drag/keyboard reordering and step-duration totals.
* **Flexible Recurrence Scheduling:** Schedule routines daily, on weekdays, or on specific days of the week with strict start-date boundaries.
* **Direct Step-Level Focus Launch:** Launch a dedicated Focus session directly from any individual routine step on the Today dashboard with full context tracking (`routineOccurrenceId` & `routineStepOccurrenceId`).
* **Planner Timeline Integration:** Schedule routine occurrences directly into the Planner timeline alongside tasks with collision avoidance, duration adjustments, and drag-and-drop support.
* **Routine-Aware Session Review:** Post-session review automatically updates step progress atomically (`pending` → `in_progress` → `completed`), handles skips/unskips, and evaluates overall routine completion.
* **Unified Commitment Tracking:** Daily streaks and evaluation models cleanly combine task commitments and routine commitments with denominator safety on skipped routines.

### 3. Focus Workspaces & Execution Engine
* **Drift-Corrected Wall-Clock Timing:** Synchronized via authoritative timestamps across `visibilitychange`, `focus`, and `pageshow` events without continuous `requestAnimationFrame` polling, keeping timer re-renders isolated from sibling panels.
* **Three Workspace Modes (with Fullscreen Portal Safety):**
  * **Standard Workspace:** Balanced focus timer, task card, transport controls, and collapsible drawers (`Tasks`, `Notes`, `Distractions`, `Settings`).
  * **Zen Workspace:** Zero-distraction minimalist mode focusing purely on the active countdown and primary work.
  * **Custom Workspace Builder:** Full-width, registry-driven multi-instance workspace (`Checklist` and `Focus Notes` up to 4 instances; `Timer Countdown` and `Session Metrics` up to 2 instances sharing one live timer channel; dedicated single-instance blocks for `Current Task`, `Session Controls`, `Active Focus`, `Distraction Logger`, and `Daily Inspiration`). Locked components sit seamlessly on the canvas without heavy card borders (`transparent` / `none` defaults), edit-mode-only chrome (`Add Widget`, `Editing Mode`, `Reset`, `Lock Layout`), hidden top-bar Quotes/Tasks/Notes toggles in Custom mode, dynamic screen-fit canvas height, RAF-coalesced desktop drag/resize snapping, normalized horizontal alignment across fullscreen and restored window widths, and responsive stacked/2-column tablet & mobile grids.
* **Clock Themes & Visual Timer Customization:** Four distinct clock faces (`Classic`, `Digital`, `Minimal`, `Segmented`) displaying `Done` upon completion, a compact visual `ClockThemePicker` reusing actual `ClockFace` previews (`24:35` static sample, zero live timer subscriptions), and a two-column **Configure Timer Countdown** studio with live hero preview, session-state preview switcher (`Focus`, `Paused`, `Break`, `Done`), dial-size segmented control, ring-behavior choice cards, ring thickness and glow sliders, and progressive disclosure for container frame styles.
* **Per-Instance Customization (`WidgetConfigDialog`):** Fullscreen-safe configuration dialog letting users toggle headers, customize surface/border/corner/spacing styles, filter checklists, isolate scratchpad scopes, and customize metric grids per widget instance.
* **Transition Sound Cues & Notifications:** Autoplay-safe segment completion sounds (`/focus_ended.wav`, `/break_ended.wav`) and permission-aware browser notifications gated by user preferences.
* **Distraction Logging & Pause Accounting:** Log interruptions and pause reasons (`Meeting`, `Phone Call`, `Emergency`, `Lunch`, `Break`, or custom) on the fly with idempotent pause-event reconciliation.
* **Session Continuity & Recovery:** Sequential `PersistenceQueue` persistence with reload/tab recovery for active and recovered-paused sessions.
* **Empathetic Session Review:** Post-session reflections capturing ratings, distractions, and qualitative notes without losing input on transient save failures.

### 4. Interactive Planner & Timeline
* **Contextual Timeline Scheduling:** Clicking an empty slot opens a compact scheduling popover to assign an existing task, create a new task, or place a schedule block with day-boundary validation.
* **Smooth Pointer-Event Resizing:** Local resize previews with collision clamping and single-commit persistence on release.
* **Backlog, Goals & Deep Links:** Priority tiers (`P1`–`P4`), decomposed subtask hierarchies, strategic goals, URL-synced tabs/selections (`/planner?tab=...`), and confirmation guards before permanent deletions.

### 5. History V2 & Journal Records
* **Deterministic Calendar Grid:** Monday-first calendar operating on canonical product dates (`YYYY-MM-DD`) without browser timezone boundary shifts, keyboard-navigable date cells, and future-day empty states.
* **Day State & Routine Outcome Integration:** Evaluates **All done**, **Partial**, **Missed**, or **Neutral** days while integrating daily `Routine Outcomes` alongside `Planned Tasks` and `Focus Sessions`.
* **Resilient Partial-Error Handling:** Independent per-resource caches and error/retry states for task occurrences, routine occurrences, session history, and monthly KPIs so one failing request never masks healthy sections or fakes a neutral/empty day.
* **Human-Centric Session Breakdown:** Clean, readable expandable rows displaying actual vs. planned duration, interval counts, pause reasons, distraction tags, and reflection notes with themed filters and pagination.

### 6. Adaptive Intelligence & Capacity Engines
* **Adaptive Daily Focus Target Engine:** Analyzes a rolling 7-day window (`TARGET_WINDOW_DAYS = 7`, requiring at least 5 active days) to suggest calibrated daily focus target adjustments (`+5m` or `-5m`, clamped to `[minTargetMinutes, maxTargetMinutes]`) while recording shadow candidate evaluations (`adaptive_shadow_recommendations`).
* **Capacity & Overload Engine:** Computes a 14-day rolling median focus capacity ($C_{14}$) and warns when scheduled work exceeds 130% (`OVERLOAD_THRESHOLD = 1.30`) of typical capacity.
* **Task Friction Detection:** Identifies unfinished tasks with repeated deferrals (`>= 3` reschedules and `< 10m` focus invested) via `GET /api/task/:id/friction`.
* **Audit & Simulation Suite:** Built-in developer dataset generator and validation suite for historical telemetry consistency checks.

### 7. Streaks & Habit Resilience
* **Meaningful Streak Tracking:** Evaluates streaks against daily focus targets and behavior metrics rather than mere binary logins.
* **Freeze Credit Protection:** Automatically uses freeze balances on designated rest days or off-days to preserve hard-earned momentum.
* **Risk Detection:** Alerts users when streaks are at risk so they can take action before losing momentum.

### 8. 14 Theme Options (13 CSS Themes + System Default)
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
* **Zero-FOUC & Accessibility:** Pre-paint theme initialization with `color-scheme` support, semantic tokens across auth screens and Electron titlebars, and system reduced-motion support (`MotionConfig reducedMotion="user"`).

### 9. Rich Notes & Scratchpad
* **Tiptap Rich-Text Editor:** Interactive editing with task checklists, blockquotes, code blocks, and embedded images (`max-height` scrollable notes lists and autosave-safe delete guards).
* **Contextual Linking:** Link notes directly to tasks, goals, or individual focus sessions.
* **Focus Scratchpad:** Jot down thoughts during a focus session without breaking concentration.

### 10. Desktop Native & Multi-Account Switcher
* **Electron Desktop Application:** Compact `40px` unified top bar with integrated window controls (`Minimize`, `Maximize/Restore`, `Close`) and drag regions on authenticated routes (auth screens keep a slim theme-aware titlebar), fixed-anchor collapsible sidebar, and OS tray support.
* **Multi-Account Switching:** Instantly switch between personal, work, and student profiles without logging out or leaking transient UI/workspace caches.
* **Global Command Palette & Shortcuts:** Keyboard-driven navigation (`⌘K` / `Ctrl+K`) and workspace shortcuts across routes.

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

## Project Documentation

* [Documentation Overview](Documentation/00%20-%20Platform%20MOC.md)
* [Frontend Architecture](Documentation/02%20-%20Architecture/Frontend%20Architecture.md)
* [Backend Architecture](Documentation/02%20-%20Architecture/Backend%20Architecture.md)
* [Focus Runtime](Documentation/03%20-%20Features/Focus%20Runtime.md) & [Persistence and Recovery](Documentation/05%20-%20Engineering/Persistence%20and%20Recovery.md)
* [Today](Documentation/03%20-%20Features/Today.md), [Planner](Documentation/03%20-%20Features/Planner.md), and [History](Documentation/03%20-%20Features/History.md)

---

## 📄 License
This project is licensed under the **MIT License**.

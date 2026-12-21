# Roadmap

Current product status organized by **Implemented**, **In Progress**, and **Planned** capabilities.

---

## Implemented

- **Authentication & Multi-Account Isolation:** Opaque Redis-backed sessions (`HttpOnly` web cookies + Electron Bearer tokens), double-submit CSRF protection, `x-account-id` guards, email OTP verification, password reset, device session management, and linked multi-account switching.
- **Security & Data Ownership Hardening:** Strict `(userId, entityId)` repository contracts, explicit schedule-block ownership checks on session start, and composite `(id, user_id)` foreign keys across task hierarchies, behavioral advisories, breakdown idempotency, and notes.
- **Today Dashboard:** Wide responsive layout, Day at a Glance summary, Next Action card with Start Focus / Mark Done, active-first task grouping, Daily Closeout rollover modal, and compact adaptive daily target callout.
- **Planner & Timeline:** Six URL-synced tabs (`Today`, `Timeline`, `Tasks`, `Routines`, `Goals`, `Notes`), single-level task hierarchy and idempotent breakdown modal, pointer-event resizing with collision clamping, contextual empty-slot scheduling, and confirmation guards on deletions.
- **Recurring Routines:** Daily and weekday-scheduled multi-step routines, step-level Focus launches, timeline scheduling, skip/unskip semantics, and unified streak accounting.
- **Focus Runtime & Custom Workspaces:** Route-persistent `FocusProvider`, drift-corrected `WallClockTimer`, sequential `PersistenceQueue` with crash/reload recovery, three workspace modes (`Standard`, `Zen`, `Custom`), 4 clock themes (`Classic`, `Digital`, `Minimal`, `Segmented`), per-instance `WidgetConfigDialog`, fullscreen portal safety, and **account-scoped PostgreSQL persistence** (`user_workspace_layouts`) with optimistic revision concurrency, offline dirty recovery, and conflict resolution.
- **History V2:** Monday-first canonical `YYYY-MM-DD` calendar grid, per-resource caching and partial-error recovery, integrated `Routine Outcomes`, and expandable session breakdowns.
- **Deterministic Adaptive Intelligence:** 7-day rolling adaptive daily target engine + counterfactual shadow telemetry (`adaptive_recommendations`, `adaptive_shadow_recommendations`), 14-day rolling median capacity & 130% overload warnings (`capacityEngine.js`), repeated-deferral task friction advisories (`taskFrictionEngine.js`), and cooldown/snooze suppression (`behavioral_advisories`).
- **Admin Console & Live Presence:** Full-width themed admin dashboard with user management, session audit, mutually-exclusive outcome metrics, developer synthetic data generator, and Redis-backed user sign-in activity / live presence (`working`, `online`, `idle`, `offline`).
- **Theme Engine & Desktop Shell:** 13 CSS themes + System Default with pre-paint initialization, `prefers-reduced-motion` support, unified `40px` Electron top bar with integrated window controls, collapsible sidebar, and global `⌘K` command palette.

---

## In Progress

- **Analytics Accuracy & Pre-AI Foundations:** Fixing dashboard summary actual-vs-planned duration accounting, hardcoded todo counts, mixed `focusTrends` windows, and UTC fallback in schedule block creation (see [AI_PRODUCT_AND_ARCHITECTURE_AUDIT.md](../AI/AI_PRODUCT_AND_ARCHITECTURE_AUDIT.md)).
- **Multi-Device Continuity Testing:** Expanded automated timezone and desktop/web sync verification.

---

## Planned

1. **AI Orchestrator & Contextual Ask Panel:** Single stateless tool-calling orchestrator in Node.js layered over deterministic services, Zod-validated structured outputs, and proposal-only mutations with user confirmation.
2. **AI-Assisted Planning & Decomposition:** Draft subtask breakdowns inside `TaskBreakdownModal` and collision-free daily draft timelines backed by `deterministicScheduler`.
3. **[[Insights]]:** Enhanced focus pattern diagnostics, diurnal focus windows, normalized distraction taxonomy, and weekly reflection summaries.
4. **[[Personas and Contexts]]:** Optional workflow templates for students, developers, and researchers.

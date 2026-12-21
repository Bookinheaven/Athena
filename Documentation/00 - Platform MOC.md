# Athena — Architecture & Product Knowledge Graph

> Technical and product documentation for Athena (Web SPA + Electron Desktop + Express 5 + PostgreSQL + Redis).

---

## 01. Product
- [[Product Overview]] — Core definition, problem statement, and domain boundaries.
- [[Product Philosophy]] — Consistency over intensity, awareness-driven habits, feedback loops.
- [[Core Loop]] — Capture → Plan → Schedule → Focus → Reflect → Review → Adapt.
- [[Product Decisions]] — Locked architectural and product semantics.
- [[Personas and Contexts]] — Shared execution engine across student, developer, and researcher workflows.

---

## 02. Architecture
- [[System Architecture]] — Client-server boundaries, stack, and macro system flow.
- [[Frontend Architecture]] — React 19, Vite, routing tree, route-persistent runtime, state hierarchy.
- [[Backend Architecture]] — Express 5 API, layered Controller–Service–Repository architecture, middleware chain.
- [[Data Model]] — PostgreSQL / Drizzle ORM schema specifications (23 tables, migrations `0000`–`0011`).
- [[State Ownership]] — Authoritative sources of truth across memory, local storage, Redis, and PostgreSQL.
- [[API Architecture]] — REST endpoint catalogue, serialization contracts, and payload schemas.
- [[Adaptive Intelligence Architecture]] — Behavioral signal inventory, derived features, deterministic adaptation layers.
- [Deployment Configuration](../docs/architecture/deployment-configuration.md) — Vercel Fluid Compute, Neon PostgreSQL, Upstash Redis, and Electron packaging.
- [Session Authentication Design](../docs/architecture/session-authentication-design.md) — Opaque Redis sessions, CSRF defense, and multi-account switching design.

---

## 03. Features
- [[Authentication]] — Opaque Redis-backed sessions, CSRF protection, email OTP verification, password reset.
- [[Profile]] — User identity, active devices, password security, account actions.
- [[Settings]] — User preferences, focus defaults, clock appearance, 14-theme engine.
- [[Today]] — Execution command center, Next Action, Day at a Glance, adaptive target callout.
- [[Tasks]] — Task lifecycle, single-level hierarchy, estimates, idempotent breakdown, friction detection.
- [[Goals]] — Strategic milestones, leaf-task progress rollup, linked work.
- [[Planner]] — Six-tab workspace: Today, Timeline, Tasks, Routines, Goals, Notes.
- [[Timeline]] — Schedule blocks, pointer resizing, contextual slot scheduling, capacity alerts.
- [[Focus]] — Standard, Zen, and Custom multi-instance workspaces with PostgreSQL persistence.
- [[Focus Runtime]] — State machine (`focusReducer`), `WallClockTimer`, `PersistenceQueue`.
- [[Sessions]] — Session entity, segment progression, pause accounting, completion semantics.
- [[Session Review]] — Post-session ratings, distraction notes, routine step updates.
- [[History]] — Monday-first calendar grid, per-resource caching, routine outcomes, session breakdown.
- [[Notes]] — TipTap rich-text notes with task/goal linking and autosave-safe deletions.
- [[Streaks and Daily Stats]] — Habit consistency engine, freeze protection, evaluation thresholds.

---

## 04. Behavioral Model
- [[Current Behavioral Model]] — Runtime behavior across planning, focus, and daily evaluation.
- [[Task Lifecycle]] — Creation, decomposition, completion, rescheduling, cancellation.
- [[Planning Model]] — Planned date vs. due date, backlog management, overdue handling.
- [[Schedule Model]] — Allocating time, conflict checks, session binding.
- [[Focus Behavior]] — Segment partitions, pause handling, early stopping.
- [[Session Lifecycle]] — Start → Active → Paused → Completed / Abandoned transitions.
- [[Daily Outcome Model]] — Success, partial, failed, neutral, and freeze-saved evaluations.
- [[Behavioral Data]] — Observable telemetry and derived analytics signals.

---

## 05. Engineering
- [[Security]] — Auth guards, CSRF, `x-account-id`, composite FKs, rate limiting.
- [[Persistence and Recovery]] — Route persistence, reload recovery, serialized write queues.
- [[Multi Account Isolation]] — User-scoped storage keys and cross-account cache isolation.
- [[Developer CLI Tools]] — Local utilities for admin/user role management (`set-admin`, `set-user`).
- [[Testing]] — Backend `node --test` and frontend Vitest suites.
- [[Known Issues]] — Documented limitations and semantic caveats.

---

## 06. Roadmap & AI Audit
- [[Roadmap]] — Implemented, in-progress, and planned capabilities.
- [[Insights]] — Behavioral telemetry interpretation roadmap.
- [[Data Collection Audit]] — Telemetry prerequisites and hygiene checks.
- [[AI Direction]] — Observant co-pilot principles and deterministic-first policy.
- [AI Product & Architecture Audit](AI/AI_PRODUCT_AND_ARCHITECTURE_AUDIT.md) — Read-only audit of current intelligence, data bugs, security prerequisites, and proposed AI architecture.

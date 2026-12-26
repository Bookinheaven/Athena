# Changelog

All notable changes to **Athena** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html). Git tags use the `vMAJOR.MINOR.PATCH` format.

> **Historical Note:** Prior to release preparation, Athena had no Git tags or published GitHub Releases. Versions `0.1.0` through `2.1.1` are **reconstructed historical milestones** mapped retrospectively to actual Git commits and PR merges (see [docs/releases/VERSION_HISTORY.md](docs/releases/VERSION_HISTORY.md)). None of the earlier versions should be treated as previously published releases.

---

## [2.2.0] - 2026-12-26

### Added
- **Ask Athena** read-only productivity assistant (sheet & docked panel, Command Palette trigger, `/settings/ai` consent settings, `GET /api/ai/status`, `POST /api/ai/ask`) disabled by default and gated by per-account `users.ai_enabled` consent.
- Deterministic backend `activitySummary` and authoritative `activitySummary.tasks` grounding (separating unfinished today vs. other unfinished tasks), native Ollama JSON Schema constrained generation, and privacy-safe `AI_MALFORMED_OUTPUT` diagnostics.
- Shared `useSignOut` hook and `resolveSafeRedirectPath` helper for safe post-login deep-link restoration.
- Expanded frontend (61 files, 369 tests) and backend (50 suites, 204 tests) regression suites.

### Improved
- Migrated all authentication screens (`AuthLayout`, `SignIn`, `SignUp`, `ForgotPassword`, `OTPVerification`, `ResetPassword`) and root app shell to Athena's semantic theme tokens across all 14 themes.
- Updated `SignIn` CTA copy to `Sign in`, checkbox label to `Keep me signed in (up to 30 days)`, natural DOM/Tab order, ARIA validation attributes, and inset password-toggle focus rings.
- Removed dead `href="#"` links and unnecessary frontend-only `agreeToTerms` checkbox from `SignUp`; replaced unverified showcase metrics with truthful product highlights.
- Stacked Ask Athena grounded task rows vertically so task titles remain legible on narrow sheets and mobile viewports.

### Fixed
- Portaled `ConfirmModal` into `fullscreenEl || document.body` to eliminate clipping inside `Topbar`, added `useId()` ARIA IDs, initial focus, `Tab`/`Shift+Tab` trapping, document-level `Escape`, and focus restoration.
- Unified all 5 sign-out entry points (`Topbar`, `Sidebar`, `Profile`, `AdminSidebar`, `CommandPalette`) onto `useSignOut` + `ConfirmModal` (eliminating `Profile`'s `401` bounce storm on `Sign out of all devices`, `AdminSidebar`'s `window.confirm`, and `CommandPalette`'s unconfirmed logout).
- Fixed `SignIn.jsx` dropping pasted whitespace identifiers, added duplicate-submit locks, awaited OTP resend, and fixed `OTPVerification.jsx` cooldown timer restart after resend.
- Added one-time session-expired notice on `401` expiry (suppressed during voluntary sign-out) and eliminated login-form flash on authenticated refresh.
- Fixed Electron `authBroker.cjs` silently swallowing logout revocation failures; credentials are now preserved for retry on network/timeout/`5xx` failures and cleared only on success or `401`.

### Changed
- Synchronized application version metadata to `2.2.0` across `frontend/package.json`, `frontend/package-lock.json`, `backend/package.json`, `backend/package-lock.json`, and `frontend/src/config/branding.js` (`v2.2.0`).

---

## [2.1.1] - 2026-12-21 *(pending merge from `dev` to `main`)*

### Fixed
- **Actual vs. Planned Focus & Break Duration:** Aggregated actual elapsed `session_segments.duration_seconds` (falling back to `sessions.total_focus_seconds` / `total_break_seconds`) instead of planned `total_duration_seconds` in `sessionRepository` and `transformSessionForDashboard`.
- **Task Completion Accounting:** Derived `todosCompleted` strictly from recorded `session_task_outcome` (`null` for `partially_completed`, missing outcomes, and `abandoned`/`skipped` sessions without explicit `not_completed`), excluding unknown counts from `generateInsights` `avgTodosCompleted`.
- **Insights Time-Window Consistency:** Aligned `generateInsights.focusTrends` to the trailing 7-day window matching `dailyComparison.thisWeek`, `moodTrend`, and `sessionsByDay`.
- **Planned Task vs. Routine Semantics:** Removed the misleading `tasksPlanned` alias from `dailyStatsRepository`, added `commitmentsPlanned`, and labeled fallback totals `"commitments"` in `MonthlyCalendar.jsx` and `DayCell.jsx`.
- **User-Timezone Schedule Dates:** Forwarded `req.timezone` in `scheduleController` and replaced UTC `.toISOString().slice(0, 10)` fallback in `scheduleService.createScheduleBlock` with `getProductDate(start, resolvedTimezone)`.

### Changed
- Synchronized application version metadata to `2.1.1` across `frontend/package.json`, `frontend/package-lock.json`, `backend/package.json`, `backend/package-lock.json`, and `frontend/src/config/branding.js` (`v2.1.1`).

### Security
- Removed unscoped `scheduleBlockRepository.{findById,findByTaskId}`; enforced SQL-scoped `findByIdForUser` and `findByTaskIdForUser` across `sessionService` and `scheduleService`.

### Known Limitations
- Deterministic adaptive/advisory logic only (no LLM, RAG, or ML runtime); no JSON workspace export/import; no marketplace or progression; session-level `session_task_outcome` only; JSON-only `requestService.js` and Electron IPC broker.

---

## [2.1.0] - 2026-12-21

### Added
- Multi-instance **Custom Workspace** builder with per-instance `WidgetConfigDialog`, normalized responsive anchors, and account-scoped PostgreSQL persistence (`user_workspace_layouts`, migration `0010`) with optimistic revision concurrency and conflict dialog.
- Four **clock themes** (`Classic`, `Digital`, `Minimal`, `Segmented`), visual `ClockThemePicker`, live timer configuration studio, and shared clock appearance controls across Settings, Standard, and Zen modes.
- Live Redis-backed **user presence & activity reporting** (`POST /api/user/presence`, `GET /api/admin/activity`) classifying `working`, `online`, `idle`, and `offline`.
- Redesigned **Profile** page with active devices management and security controls.

### Improved
- Today & Planner UX overhaul (Day at a Glance, Next Action inline Mark Done, active-first grouping, History routine outcomes).
- Accessibility, `color-scheme`, reduced-motion, and semantic token refinements across all 13 CSS themes + System Default.
- Unified `40px` Electron draggable top bar with integrated window controls and smooth collapsible sidebar.
- Rewritten `README.md` with Mermaid architecture diagrams and pruned obsolete documentation.

### Fixed
- Focus session recovery edge cases and theme-aware modals/portals.

### Security
- **Task Occurrence IDOR Fix:** Enforced explicit `(userId, taskId)` scoping in `taskOccurrenceRepository.findByTaskId` and `taskOccurrenceService`.
- **Notes Ownership & Composite FKs (`0011`):** Owner verification on create/update, removed unscoped fallbacks, added `uq_goals_id_user`, and enforced composite `(id, user_id)` FKs with column-level `ON DELETE SET NULL`.
- Explicit schedule-block ownership check on session start and strict `(userId, occurrenceId)` contract on `routineOccurrenceRepository.findById`.

---

## [2.0.0] - 2026-12-16

### Added
- **Opaque Redis-backed sessions** (`HttpOnly` web cookies + Electron IPC Bearer broker), PostgreSQL `auth_sessions` registry, double-submit CSRF protection, `x-account-id` guards, and distributed Redis/Upstash rate limiters.
- **Adaptive recommendations & shadow telemetry** (`adaptive_recommendations`, `adaptive_shadow_recommendations`), cooldown backoff, and `evaluationHygiene.js`.
- **Task estimation (`estimated_minutes`), server-managed `completed_at`, single-level task hierarchy (`parent_task_id`), and idempotent breakdown (`task_breakdown_requests`).**
- **Persistent behavioral advisories** (`behavioral_advisories`) for task friction and capacity overload.
- Pause-reason persistence and contextual Planner empty-slot scheduling.

### Changed
- **BREAKING:** Replaced JWT cookie authentication with opaque Redis-backed sessions and standardized API response contracts (`refactor!` `7570725`, `6f5959c`, `9e31090`).
- Switched `frontend/src/config/branding.js` to read `VITE_APP_VERSION`.

### Improved
- Focus timer render isolation (removed continuous `requestAnimationFrame` polling).
- Custom Workspace RAF-coalesced drag/resize performance.
- Context memoization, narrowed store subscriptions, lazy route code splitting, and incremental streak processing.

### Security
- Domain-separated HMAC-SHA256 secrets (`SESSION_HMAC_SECRET`, `OTP_HMAC_SECRET`), fail-closed auth/heavy limiters, Electron non-browser login guard, and credential redaction.

---

## [1.1.0] - 2026-10-18

### Added
- **Recurring Routines** (daily/weekday schedules, ordered steps, timeline integration, skip/unskip occurrences, and step-level Focus launches/review).
- Unified routine and task streak evaluation.
- **History V2** monthly KPI cards and improved error states.

### Fixed
- Enhanced session error handling and validation (`e53e1e2`).

---

## [1.0.0] - 2026-10-13

### Added
- **Repository layer**, `schedule_blocks` table, `targetEngine.js` (7-day adaptive daily target), `capacityEngine.js` (14-day rolling median workload capacity), and task friction detection (`b92805f`).
- Active session recovery prompt (`68d7412`).
- Enhanced Admin user data retrieval and session management (`c6ee118`, `28fd5aa`).

### Changed
- **BREAKING:** Migrated backend architecture from MongoDB/Mongoose to **Express 5, PostgreSQL, and Drizzle ORM** (`08b0656`).

---

## [0.5.0] - 2026-10-05

### Added
- Enhanced scheduling, task tracking, multi-task session outcomes, and portal `container` prop support.
- Reorganized and expanded Athena product documentation.

### Improved
- Broad frontend/backend structural reorganization and centralized user data/settings management (`PR #5`).

---

## [0.4.1] - 2026-09-27

### Added
- Backend environment configuration and validation (`76af2fd`, `fde6c8e`).

### Changed
- Migrated transactional email delivery to Brevo (`aa239b9`).

### Improved
- Refined streak/daily-stats handling and admin error handling (`PR #4`).

---

## [0.4.0] - 2026-07-29

### Added
- Native **Electron desktop application** migration (`4ece71f`, `41dc94d`).
- Multi-account support, keyboard shortcuts, theme customization, and `ConfirmModal`.
- Multi-task focus sessions, completion types, cancelled task support, and Planner overhaul.

### Fixed
- Quotes panel drag bug (`6d9deeb`).

---

## [0.3.0] - 2026-04-04

### Added
- Session state machine and time engine (`9e01dfe`, `4fb1da8`).
- Notes, Tasks, Goals models, UserService/settings APIs, and streak APIs.
- Initial Planner UI, upgraded TipTap editor, role-based layouts, and draggable floating focus panels (`PR #3`).

### Fixed
- Auto-start timer bug (`1264567`) and time engine/autosave fixes (`c22466b`).

---

## [0.2.0] - 2026-02-13

### Added
- Streak tracking system, motivational quotes API, and today's insights route (`PR #2`).

### Improved
- Improved session autosave flow (`1be7aba`).

### Fixed
- Streak day rollover logic error (`92f6e84`).

---

## [0.1.0] - 2025-11-02

### Added
- Initial frontend/backend scaffold, login system, basic focus timer page, session saving, role-based admin routes, dashboard last-session fetch, and initial insight logic (`3e8b892` → `79f3687`).

[2.1.1]: https://github.com/Bookinheaven/Athena/compare/6f7fac0...1886459
[2.1.0]: https://github.com/Bookinheaven/Athena/compare/dcf0b25...6f7fac0
[2.0.0]: https://github.com/Bookinheaven/Athena/compare/5f5b98f...dcf0b25
[1.1.0]: https://github.com/Bookinheaven/Athena/compare/455b616...5f5b98f
[1.0.0]: https://github.com/Bookinheaven/Athena/compare/6fcd408...455b616
[0.5.0]: https://github.com/Bookinheaven/Athena/compare/52df16b...6fcd408
[0.4.1]: https://github.com/Bookinheaven/Athena/compare/18fc6f4...52df16b
[0.4.0]: https://github.com/Bookinheaven/Athena/compare/ea717d6...18fc6f4
[0.3.0]: https://github.com/Bookinheaven/Athena/compare/3477e2b...ea717d6
[0.2.0]: https://github.com/Bookinheaven/Athena/compare/79f3687...3477e2b
[0.1.0]: https://github.com/Bookinheaven/Athena/compare/3e8b892...79f3687

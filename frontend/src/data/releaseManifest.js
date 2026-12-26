/**
 * Local structured release manifest for Athena.
 *
 * Source of truth:
 * - docs/releases/VERSION_HISTORY.md
 * - docs/releases/v*.md
 *
 * Transparency notice:
 * No Git tags or GitHub Releases exist in this repository yet. Every entry below
 * is a reconstructed historical milestone derived retrospectively from Git history,
 * PR merges, and architectural boundaries. No runtime GitHub API calls or invented
 * release URLs are used.
 */

export const USER_PROJECT_LINKS = Object.freeze([
  Object.freeze({
    id: "repository",
    label: "GitHub",
    url: "https://github.com/Bookinheaven/Athena",
  }),
  Object.freeze({
    id: "changelog",
    label: "Changelog",
    url: "https://github.com/Bookinheaven/Athena/blob/main/CHANGELOG.md",
  }),
]);

export const PROJECT_LINKS = Object.freeze([
  Object.freeze({
    id: "repository",
    label: "Source Repository",
    description: "GitHub repository and source code",
    url: "https://github.com/Bookinheaven/Athena",
  }),
  Object.freeze({
    id: "readme",
    label: "README",
    description: "Product overview, architecture, and local setup",
    url: "https://github.com/Bookinheaven/Athena/blob/main/README.md",
  }),
  Object.freeze({
    id: "changelog",
    label: "Changelog",
    description: "Summary of reconstructed versions and updates",
    url: "https://github.com/Bookinheaven/Athena/blob/main/CHANGELOG.md",
  }),
  Object.freeze({
    id: "version-history",
    label: "Version History Map",
    description: "Full Git commit evidence and classification notes",
    url: "https://github.com/Bookinheaven/Athena/blob/main/docs/releases/VERSION_HISTORY.md",
  }),
]);

export const RELEASE_MANIFEST = Object.freeze([
  Object.freeze({
    version: "2.2.0",
    tag: "v2.2.0",
    date: "2026-12-26",
    commitSha: "ba609cb421d0f9b4c74ab6df4053e6dd820ba11b",
    shortSha: "ba609cb",
    previousVersion: "v2.1.1",
    commitRange: "1886459..ba609cb",
    branchNote: "On dev (pending merge to main)",
    releaseType: "minor",
    classification: "reconstructed",
    classificationLabel: "Reconstructed historical milestone",
    confidence: "high",
    published: false,
    isCurrentCandidate: true,
    onMain: false,
    summary:
      "Minor feature and reliability release introducing Ask Athena (read-only AI assistant, disabled by default), Electron IPC cancellation and logout reliability, and complete authentication UX polish across all 14 themes.",
    userSummary:
      "Introducing Ask Athena, improved sign-in/sign-out reliability, and full theme support on auth screens.",
    userHighlights: Object.freeze([
      "Ask Athena read-only assistant with verified activity summaries and opt-in consent",
      "Unified sign-out confirmation, reliable session expiry handling, and deep-link redirects",
      "Authentication pages now match all 14 themes with improved accessibility",
    ]),
    highlights: Object.freeze([
      "Added Ask Athena read-only productivity assistant with deterministic activity summaries and Ollama native JSON Schema output",
      "Propagated Electron IPC cancellation and explicit logout/logout-all revocation errors without leaking tokens",
      "Portaled ConfirmModal to body/fullscreen with Escape dismissal, Tab/Shift+Tab trapping, and focus restoration",
      "Centralized all 5 sign-out entry points on useSignOut and AuthContext",
      "Fixed SignIn whitespace handling, natural Tab order, OTP resend cooldown, and safe redirect preservation",
      "Migrated all auth pages to semantic theme tokens and removed dead legal links and frontend-only terms gate",
    ]),
    sections: Object.freeze({
      added: Object.freeze([
        "Ask Athena panel/sheet, Command Palette trigger, /settings/ai consent controls, and GET /api/ai/status + POST /api/ai/ask endpoints.",
        "Shared useSignOut hook and resolveSafeRedirectPath utility.",
      ]),
      fixed: Object.freeze([
        "ConfirmModal clipping inside Topbar and broken keyboard/focus handling.",
        "Profile Sign out of all devices bypassing AuthContext and causing a 401 bounce storm.",
        "Electron authBroker silently swallowing logout revocation failures.",
        "Ask Athena grounded task titles truncating on narrow sheets and mobile viewports.",
        "SignIn pasted whitespace dropping, Tab order jumping to Forgot password, and OTP resend timer not restarting.",
      ]),
      security: Object.freeze([
        "AI remains disabled by default; server availability and per-user persisted consent remain separate gates.",
        "No raw prompts, completions, emails, or tokens enter telemetry or IPC error payloads.",
        "Safe redirect validation rejects external, protocol-relative, backslash, control-char, and auth-loop paths.",
      ]),
      technical: Object.freeze([
        "Synchronized version metadata to 2.2.0 across frontend/backend package manifests and branding config.",
        "Expanded automated coverage to 61 frontend Vitest files (369 tests) and 50 backend test suites (204 tests).",
      ]),
      limitations: Object.freeze([
        "Ask Athena is read-only and single-turn; conversations are not persisted.",
        "Model prose under AI interpretation remains unverified; backend activitySummary is authoritative.",
      ]),
      upgradeNotes: Object.freeze([
        "AI stays disabled unless explicitly configured via server environment variables and enabled per account in Settings.",
      ]),
    }),
  }),
  Object.freeze({
    version: "2.1.1",
    tag: "v2.1.1",
    date: "2026-12-21",
    commitSha: "18864599386174a751aac2583793afb0542f83e7",
    shortSha: "1886459",
    previousVersion: "v2.1.0",
    commitRange: "6f7fac0..1886459",
    branchNote: "Currently on dev (1 commit ahead of main, pending merge)",
    releaseType: "patch",
    classification: "reconstructed",
    classificationLabel: "Reconstructed historical milestone",
    confidence: "high",
    published: false,
    isCurrentCandidate: false,
    onMain: false,
    summary:
      "Patch-level data accuracy, timezone correctness, and ownership hardening release ensuring productivity metrics, task completion accounting, and scheduled dates reflect authoritative persisted state.",
    userSummary:
      "More accurate focus time, insights trends, and timezone-aware scheduling.",
    userHighlights: Object.freeze([
      "Insights and dashboard totals now reflect actual time focused",
      "Weekly trend charts stay aligned to the last 7 days",
      "Scheduled tasks follow your local timezone more reliably",
    ]),
    highlights: Object.freeze([
      "Separated actual elapsed focus/break durations from planned durations in dashboard analytics",
      "Removed hardcoded task completion defaults for honest partial and skipped outcome accounting",
      "Aligned 7-day insights focus trends strictly to the trailing week window",
      "Replaced misleading tasksPlanned alias with commitmentsPlanned semantics",
      "Added user-timezone schedule date fallback and removed unscoped schedule-block lookups",
    ]),
    sections: Object.freeze({
      fixed: Object.freeze([
        "Summed actual elapsed session_segments.duration_seconds in sessionRepository.findUserSessionDashboardSummaries and transformSessionForDashboard, keeping planned durations separate.",
        "Removed hardcoded todosCompleted = todoCount and todos[].status = \"Completed\" defaults; partially completed, missing, abandoned, and skipped sessions without explicit outcomes report null.",
        "Aligned generateInsights.focusTrends strictly to the trailing 7-day window (thisWeekStart..todayProductDate).",
        "Exposed commitmentsPlanned instead of the combined tasksPlanned alias in dailyStatsRepository.toDomainDailyStats and updated calendar fallback labels.",
        "Forwarded req.timezone in scheduleController and replaced UTC date slicing with getProductDate(start, resolvedTimezone) with safe UTC fallback.",
      ]),
      security: Object.freeze([
        "Removed unscoped scheduleBlockRepository.findById and findByTaskId methods; enforced explicit SQL-scoped findByIdForUser and findByTaskIdForUser lookups across sessionService and scheduleService.",
      ]),
      technical: Object.freeze([
        "Zero database migrations (schema remains at 0000–0011, 23 tables).",
        "Synchronized release version metadata to 2.1.1 across frontend/backend packages, lockfiles, and branding.js fallback.",
      ]),
      limitations: Object.freeze([
        "Zero LLM, AI, RAG, vector, or Python runtime features exist on v2.1.1; experimental prototypes remain on unmerged branches.",
        "Custom Workspace JSON export/import, marketplace, and progression systems are not implemented.",
        "Multi-task sessions store a single session-level outcome rather than per-task outcomes inside session_tasks.",
        "21 PostgreSQL/Redis integration suites require Docker services before final tagging.",
      ]),
      upgradeNotes: Object.freeze([
        "Merge dev (1886459) into main (6f7fac0) and commit release files before creating the annotated v2.1.1 tag.",
        "Ensure migrations 0010 and 0011 are applied on target PostgreSQL databases.",
        "Rebuild Electron installers so packaged desktop builds report 2.1.1.",
      ]),
    }),
  }),
  Object.freeze({
    version: "2.1.0",
    tag: "v2.1.0",
    date: "2026-12-21",
    commitSha: "6f7fac06c4030464f67d5896e20364125a432d39",
    shortSha: "6f7fac0",
    previousVersion: "v2.0.0",
    commitRange: "dcf0b25..6f7fac0",
    branchNote: "PR #9 (dev → main)",
    releaseType: "minor",
    classification: "reconstructed",
    classificationLabel: "Reconstructed historical milestone",
    confidence: "high",
    published: false,
    isCurrentCandidate: false,
    onMain: true,
    summary:
      "Major feature and UX milestone introducing multi-instance Custom Workspaces with PostgreSQL account sync, 4 visual clock themes, Appearance Studio, live Redis presence, unified 40px Electron top bar, Profile redesign, and M0-A ownership hardening.",
    userSummary:
      "Customizable workspaces, four clock styles, refreshed themes, and account sync.",
    userHighlights: Object.freeze([
      "Save your custom workspace layout across devices",
      "Pick from Classic, Digital, Minimal, and Segmented timer faces",
      "Cleaner top bar, collapsible sidebar, and redesigned Profile",
    ]),
    highlights: Object.freeze([
      "Registry-driven multi-instance Custom Workspace with PostgreSQL account sync (migration 0010)",
      "Four clock themes (Classic, Digital, Minimal, Segmented) and visual ClockThemePicker",
      "Live Redis-backed user presence states (working, online, idle, offline) and admin activity controls",
      "Unified 40px Electron draggable top bar, smooth collapsible sidebar, and Profile redesign",
      "Notes composite owner foreign keys (migration 0011) and task occurrence IDOR fixes",
    ]),
    sections: Object.freeze({
      added: Object.freeze([
        "Multi-instance Custom Workspace with per-instance WidgetConfigDialog, normalized responsive positions, and user_workspace_layouts persistence (0010) with optimistic revision checks and conflict dialog.",
        "Classic, Digital, Minimal, and Segmented clock faces with live configuration studio and shared appearance settings across Standard and Zen modes (ambient glow off by default).",
        "Redis heartbeat presence tracking classifying working, online, idle, and offline states with admin session revocation.",
        "Today & Planner enhancements: consolidated Day at a Glance, Next Action inline completion, active-first grouping, Daily Closeout actions, and improved History views.",
        "Profile redesign with Active Devices management, password security section, and quick preference links.",
      ]),
      improved: Object.freeze([
        "Accessibility, color-scheme, reduced-motion, and semantic token refinements across all 13 CSS themes plus System Default.",
        "Unified 40px Electron top bar with integrated window controls and smooth collapsible sidebar.",
        "Hardened focus session recovery and refreshed README, architecture diagrams, and product documentation.",
      ]),
      security: Object.freeze([
        "Enforced owner validation on note create/update, added uq_goals_id_user, and enforced composite (id, user_id) foreign keys with column-level ON DELETE SET NULL (migration 0011).",
        "Enforced explicit (userId, taskId) scoping in taskOccurrenceRepository.findByTaskId and strict owner checks across schedule-block and routine-occurrence lookups.",
      ]),
      limitations: Object.freeze([
        "At commit 6f7fac0, planned-vs-actual duration analytics, hardcoded todosCompleted, mixed focusTrends window, and UTC schedule fallback were still present (addressed in v2.1.1).",
        "Custom Workspace JSON export/import and LLM/AI features are not implemented.",
      ]),
      upgradeNotes: Object.freeze([
        "Apply Drizzle migrations 0010_user_workspace_layouts.sql and 0011_notes_ownership_composite_fks.sql; migration 0011 performs a pre-flight cross-user integrity check.",
      ]),
    }),
  }),
  Object.freeze({
    version: "2.0.0",
    tag: "v2.0.0",
    date: "2026-12-16",
    commitSha: "dcf0b25916f62e77b75c6053659cc87b8db448c0",
    shortSha: "dcf0b25",
    previousVersion: "v1.1.0",
    commitRange: "5f5b98f..dcf0b25",
    branchNote: "PR #8 (dev → main)",
    releaseType: "major",
    classification: "reconstructed",
    classificationLabel: "Reconstructed historical milestone",
    confidence: "high",
    published: false,
    isCurrentCandidate: false,
    onMain: true,
    summary:
      "Breaking platform overhaul replacing JWT cookie authentication with opaque Redis-backed sessions and CSRF protection, introducing task estimation, single-level hierarchy, behavioral advisories, adaptive shadow telemetry, and major frontend performance improvements.",
    userSummary:
      "Faster focus timer, subtasks, time estimates, and stronger session security.",
    userHighlights: Object.freeze([
      "Add subtasks and time estimates directly to tasks",
      "Smoother focus timer and drag-and-drop workspace performance",
      "Stronger account protection and pause-reason tracking",
    ]),
    highlights: Object.freeze([
      "Breaking: opaque Redis-backed sessions, HMAC-SHA256 hashing, auth_sessions registry, and double-submit CSRF",
      "Task estimation, server-managed completed_at timestamps, and single-level parent-child hierarchy",
      "Persistent behavioral advisories and adaptive shadow recommendation telemetry",
      "Focus timer render isolation, route-level code splitting, and RAF-coalesced Custom Workspace drag/resize",
      "Bounded pagination and O(1) incremental streak replay",
    ]),
    sections: Object.freeze({
      added: Object.freeze([
        "Opaque 256-bit Redis sessions hashed with HMAC-SHA256, PostgreSQL auth_sessions device registry, Electron IPC Bearer broker, CSRF double-submit protection, and distributed rate limiters.",
        "Persisted adaptive_recommendations and adaptive_shadow_recommendations tables with cooldown backoff and evaluation hygiene utilities.",
        "Task estimated_minutes, server-managed completed_at, DB-triggered single-level parent_task_id hierarchy, and idempotent subtask breakdown requests.",
        "Server-persisted dismiss/snooze suppression for task friction and capacity overload (behavioral_advisories).",
        "Pause-reason persistence and improved Planner empty-slot scheduling, date handling, and filtering.",
      ]),
      improved: Object.freeze([
        "Removed continuous requestAnimationFrame polling during active focus and isolated 1 Hz timer ticks from sibling panels.",
        "Memoized providers, narrowed store subscriptions, lazy-loaded route chunks, and refined global shortcuts.",
        "Coalesced Custom Workspace pointer drag/resize events via requestAnimationFrame and minimized mid-drag storage writes.",
        "Improved TipTap notes editor accessibility, performance, planner styling, and semantic theme tokens.",
      ]),
      technical: Object.freeze([
        "Breaking: JWT authentication replaced by opaque Redis sessions, CSRF, and x-account-id guards.",
        "Breaking: Standardized API response contracts and PostgreSQL migrations 0003–0009 (332 files changed in PR #8).",
        "Switched branding.js version to read VITE_APP_VERSION with fallback.",
      ]),
      security: Object.freeze([
        "Introduced separate SESSION_HMAC_SECRET and OTP_HMAC_SECRET, fail-closed rate limiters, Electron non-browser login guard, and credential redaction.",
      ]),
      limitations: Object.freeze([
        "PostgreSQL Custom Workspace persistence, 4 clock themes, live presence, and M0-A/M0-B fixes landed later in v2.1.0 and v2.1.1.",
        "Zero LLM/AI/RAG runtime features; all adaptive and advisory logic is deterministic.",
      ]),
      upgradeNotes: Object.freeze([
        "Breaking upgrade: requires Redis 7 / Upstash, distinct 43-char base64url OTP_HMAC_SECRET and SESSION_HMAC_SECRET, migrations 0003–0009, and re-authentication of prior JWT sessions.",
      ]),
    }),
  }),
  Object.freeze({
    version: "1.1.0",
    tag: "v1.1.0",
    date: "2026-10-18",
    commitSha: "5f5b98f6ab90a8fa1ee269bc6f02de5d18e9f15c",
    shortSha: "5f5b98f",
    previousVersion: "v1.0.0",
    commitRange: "455b616..5f5b98f",
    branchNote: "PR #7 (refactor/fb)",
    releaseType: "minor",
    classification: "reconstructed",
    classificationLabel: "Reconstructed historical milestone",
    confidence: "high",
    published: false,
    isCurrentCandidate: false,
    onMain: true,
    summary:
      "Introduced Recurring Routines end-to-end across database, API, Planner timeline, Focus review, and streak calculations, alongside History V2 monthly KPIs and improved session error handling.",
    userSummary:
      "Recurring daily routines and a refreshed monthly History view.",
    userHighlights: Object.freeze([
      "Create multi-step routines that repeat and connect to your timeline",
      "See routine commitments included in your daily streak",
      "Review monthly summaries and outcomes in History",
    ]),
    highlights: Object.freeze([
      "Recurring multi-step routines with CRUD, timeline linking, and skip/unskip workflows",
      "Routine-aware post-session review updating step outcomes atomically",
      "Unified routine and task commitments in daily streak evaluation",
      "History V2 monthly KPI overview cards and improved error handling",
    ]),
    sections: Object.freeze({
      added: Object.freeze([
        "Recurring multi-step routines with database tables/migrations, CRUD endpoints, Planner Routines tab, schedule-block linking, and skip/unskip occurrence workflows.",
        "Post-session review updates routine step outcomes atomically.",
        "Integrated routine commitments into daily streak evaluation.",
        "History V2 error handling improvements and monthly KPI overview cards.",
      ]),
      improved: Object.freeze([
        "Simplified target management localStorage state and UI.",
        "Refreshed README with shadcn/ui badge and feature highlights.",
      ]),
      fixed: Object.freeze([
        "Enhanced session error handling and validation.",
      ]),
      technical: Object.freeze([
        "Added routines, routine_steps, routine_occurrences, and routine_step_occurrences tables and migrations (82 files changed in PR #7).",
      ]),
      limitations: Object.freeze([
        "Still used legacy JWT cookie auth prior to v2.0.0.",
        "Single-level task hierarchies and PostgreSQL Custom Workspace sync arrived in v2.0.0 and v2.1.0.",
      ]),
      upgradeNotes: Object.freeze([
        "Apply routine database migrations before deploying backend and frontend updates.",
      ]),
    }),
  }),
  Object.freeze({
    version: "1.0.0",
    tag: "v1.0.0",
    date: "2026-10-13",
    commitSha: "455b6165d32c546b1c6e683a40ddfbabd9679d00",
    shortSha: "455b616",
    previousVersion: "v0.5.0",
    commitRange: "6fcd408..455b616",
    branchNote: "PR #6 (feat/admin)",
    releaseType: "major",
    classification: "reconstructed",
    classificationLabel: "Reconstructed historical milestone",
    confidence: "high",
    published: false,
    isCurrentCandidate: false,
    onMain: true,
    summary:
      "Major architectural migration replacing MongoDB/Mongoose with Express 5, PostgreSQL, and Drizzle ORM, introducing a dedicated repository layer, schedule blocks, deterministic adaptive target/capacity engines, task friction detection, and session recovery prompts.",
    userSummary:
      "Smarter daily target suggestions, schedule blocks, and session recovery.",
    userHighlights: Object.freeze([
      "Resume or discard interrupted focus sessions safely",
      "Adaptive daily focus targets based on recent progress",
      "Reliable timeline scheduling blocks and rebuilt data layer",
    ]),
    highlights: Object.freeze([
      "Breaking: migrated backend from MongoDB/Mongoose to Express 5, PostgreSQL, and Drizzle ORM",
      "Controller → Service → Repository layered architecture with schedule_blocks",
      "Deterministic adaptive target (7-day) and capacity (14-day median) engines",
      "Task friction detection and active session recovery prompt",
      "Expanded admin user data, session inspection, and dev data tools",
    ]),
    sections: Object.freeze({
      added: Object.freeze([
        "Relational PostgreSQL schema via Drizzle ORM (streaks, daily_stats, goals, notes, schedule_blocks, etc.) with Controller → Service → Repository layering.",
        "Deterministic targetEngine.js (7-day rolling adaptive targets) and capacityEngine.js (14-day rolling median workload capacity).",
        "Task friction detection flagging repeatedly deferred tasks with low focus time.",
        "Active session recovery prompt for safe resume or discard of interrupted sessions.",
        "Expanded admin user data retrieval, session inspection, and developer data management utilities.",
      ]),
      improved: Object.freeze([
        "Stronger relational integrity, transactional workflows, and service/persistence separation.",
        "Expanded internal architecture documentation.",
      ]),
      technical: Object.freeze([
        "Breaking: complete database engine switch from MongoDB to PostgreSQL and Express 5 upgrade (98 files changed in PR #6).",
      ]),
      limitations: Object.freeze([
        "No recurring routines yet (added in v1.1.0); still used legacy JWT cookies prior to v2.0.0.",
        "Adaptive logic is strictly deterministic heuristics and statistics (no LLM or ML).",
      ]),
      upgradeNotes: Object.freeze([
        "Requires provisioning PostgreSQL and running Drizzle migrations; MongoDB data is not automatically converted.",
      ]),
    }),
  }),
  Object.freeze({
    version: "0.5.0",
    tag: "v0.5.0",
    date: "2026-10-05",
    commitSha: "6fcd408aa2a84a8df52dc9ab84fc867d57abe655",
    shortSha: "6fcd408",
    previousVersion: "v0.4.1",
    commitRange: "52df16b..6fcd408",
    branchNote: "PR #5 (refactor/fe-be)",
    releaseType: "minor",
    classification: "reconstructed",
    classificationLabel: "Reconstructed historical milestone",
    confidence: "medium",
    published: false,
    isCurrentCandidate: false,
    onMain: true,
    summary:
      "Comprehensive frontend and backend reorganization preparing Athena for relational persistence, improving scheduling, task tracking, multi-task session outcomes, portal rendering, and product documentation.",
    userSummary:
      "Improved scheduling, task tracking, and fullscreen overlay support.",
    userHighlights: Object.freeze([
      "Track outcomes across multi-task focus sessions",
      "Smoother dialogs and menus inside fullscreen focus mode",
    ]),
    highlights: Object.freeze([
      "Major frontend component and backend module reorganization (379 files)",
      "Enhanced scheduling, task selection, and multi-task session outcome recording",
      "Portal container prop support for overlays and fullscreen compatibility",
      "Reorganized and expanded Athena product documentation",
    ]),
    sections: Object.freeze({
      added: Object.freeze([
        "Enhanced scheduling and task management capabilities.",
        "Multi-task session outcome recording.",
        "Portal container prop support for overlays and fullscreen compatibility.",
        "Reorganized and expanded Athena product documentation.",
      ]),
      improved: Object.freeze([
        "Major frontend component/layout reorganization.",
        "Enhanced user session handling, centralized user data management, and settings reset flows.",
        "Centralized placeholder constants and improved task selection logic.",
      ]),
      technical: Object.freeze([
        "Merged via PR #5 (379 files changed); last major milestone on MongoDB/Mongoose prior to v1.0.0.",
      ]),
      limitations: Object.freeze([
        "No PostgreSQL/Drizzle relational integrity, recurring routines, or opaque Redis sessions yet.",
        "Confidence rated Medium because extensive internal refactoring overlapped with feature changes inside a single PR.",
      ]),
      upgradeNotes: Object.freeze([
        "Internal frontend and backend module layout changed substantially compared to v0.4.1.",
      ]),
    }),
  }),
  Object.freeze({
    version: "0.4.1",
    tag: "v0.4.1",
    date: "2026-09-27",
    commitSha: "52df16b0428004caec3ac3019a21cd42d2845dcf",
    shortSha: "52df16b",
    previousVersion: "v0.4.0",
    commitRange: "18fc6f4..52df16b",
    branchNote: "PR #4 (refactor/backend)",
    releaseType: "patch",
    classification: "reconstructed",
    classificationLabel: "Reconstructed historical milestone",
    confidence: "high",
    published: false,
    isCurrentCandidate: false,
    onMain: true,
    summary:
      "Patch-level backend hardening and operational maintenance introducing environment validation, Brevo transactional email delivery, refined streak/daily-stats handling, and improved admin error handling.",
    userSummary:
      "Improved email reliability, streak accuracy, and stability.",
    userHighlights: Object.freeze([
      "More dependable streak calculations and daily summaries",
      "Upgraded transactional email delivery",
    ]),
    highlights: Object.freeze([
      "Centralized backend environment configuration and validation",
      "Migrated transactional email delivery to Brevo",
      "Refined streak calculation, daily stats, and admin session error handling",
    ]),
    sections: Object.freeze({
      improved: Object.freeze([
        "Centralized backend environment configuration and validation.",
        "Switched transactional email delivery to Brevo.",
        "Refined streak calculation and daily stats handling.",
        "Improved admin session management and error handling.",
        "Ignored environment files in Git and refreshed README.",
      ]),
      technical: Object.freeze([
        "Merged via PR #4 (29 files changed).",
      ]),
      limitations: Object.freeze([
        "Legacy MongoDB backend prior to PostgreSQL migration (v1.0.0).",
        "Requires Brevo API credentials for outbound transactional email.",
      ]),
      upgradeNotes: Object.freeze([
        "Configure validated backend environment variables including Brevo keys before starting the server.",
      ]),
    }),
  }),
  Object.freeze({
    version: "0.4.0",
    tag: "v0.4.0",
    date: "2026-07-29",
    commitSha: "18fc6f4852ab416e8b5f0204f837475e73d295b2",
    shortSha: "18fc6f4",
    previousVersion: "v0.3.0",
    commitRange: "ea717d6..18fc6f4",
    branchNote: "Merge feature/planner-page",
    releaseType: "minor",
    classification: "reconstructed",
    classificationLabel: "Reconstructed historical milestone",
    confidence: "high",
    published: false,
    isCurrentCandidate: false,
    onMain: true,
    summary:
      "Expanded Athena into an Electron desktop application alongside the web app, adding multi-account support, keyboard shortcuts, theme customization, multi-task focus sessions, completion types, and a major Planner overhaul.",
    userSummary:
      "Desktop app launch with themes, keyboard shortcuts, and multi-account switching.",
    userHighlights: Object.freeze([
      "Use Athena on desktop alongside the web app",
      "Switch accounts, pick themes, and navigate with shortcuts",
      "Focus on multiple tasks in a single session",
    ]),
    highlights: Object.freeze([
      "Electron desktop shell alongside the web application",
      "Multi-account support, keyboard shortcuts, and theme customization",
      "Multi-task focus sessions, completion types, and cancelled tasks",
      "Planner overhaul and ConfirmModal for destructive/logout actions",
    ]),
    sections: Object.freeze({
      added: Object.freeze([
        "Multi-task focus sessions and Planner overhaul with completion types and cancelled task support.",
        "ConfirmModal for destructive and logout actions.",
        "Electron desktop shell migration.",
        "Multi-account support, keyboard shortcuts, and theme customization.",
      ]),
      improved: Object.freeze([
        "Overall UI/UX design refinement during Electron migration and header layout updates.",
      ]),
      fixed: Object.freeze([
        "Resolved quotes panel drag interaction bug.",
      ]),
      technical: Object.freeze([
        "First commit adding hardcoded version: \"V0.1\" in branding.js (4ece71f).",
        "Merged feature/planner-page into main (70 files changed).",
      ]),
      limitations: Object.freeze([
        "Still using MongoDB/Mongoose backend and legacy JWT auth.",
        "No recurring routines, History V2, PostgreSQL Custom Workspace sync, or adaptive engines yet.",
      ]),
      upgradeNotes: Object.freeze([
        "Requires Electron dependencies for desktop mode (npm run dev:desktop).",
      ]),
    }),
  }),
  Object.freeze({
    version: "0.3.0",
    tag: "v0.3.0",
    date: "2026-04-04",
    commitSha: "ea717d635fc4de4efbe39e42399409c3ccb1754f",
    shortSha: "ea717d6",
    previousVersion: "v0.2.0",
    commitRange: "3477e2b..ea717d6",
    branchNote: "PR #3",
    releaseType: "minor",
    classification: "reconstructed",
    classificationLabel: "Reconstructed historical milestone",
    confidence: "high",
    published: false,
    isCurrentCandidate: false,
    onMain: true,
    summary:
      "Turned Athena from a timer-and-streak app into a structured planning workspace with a session state machine, Tasks, Goals, TipTap Notes, Planner UI, centralized settings/streak APIs, and draggable floating focus panels.",
    userSummary:
      "Introduced Tasks, Goals, rich Notes, Planner, and floating focus panels.",
    userHighlights: Object.freeze([
      "Plan work with Tasks, Goals, and rich-text Notes",
      "Arrange floating panels inside Focus mode",
    ]),
    highlights: Object.freeze([
      "Session state machine and modular time engine",
      "Notes, Tasks, Goals models, and centralized UserService/settings/streak APIs",
      "TipTap rich-text Notes editor and initial Planner UI",
      "Draggable floating focus panels and role-based layouts",
    ]),
    sections: Object.freeze({
      added: Object.freeze([
        "Session state machine and time engine.",
        "Role-based frontend layouts, Topbar, FocusHeader, sidebar, and ThemeToggle.",
        "Notes, Tasks, and Goals data models plus UserService and user settings APIs.",
        "Centralized streak logic and streak-specific API/frontend services.",
        "Initial Planner UI with action bar and cards, TipTap rich-text Notes editor, and draggable floating focus panels with todos.",
      ]),
      improved: Object.freeze([
        "Modularized timer, session control, and autosave services.",
        "Reorganized architecture and authentication documentation; added Bearer token middleware support.",
      ]),
      fixed: Object.freeze([
        "Fixed auto-start timer bug, time engine/autosave issues, and dashboard/streak hardening.",
      ]),
      technical: Object.freeze([
        "Merged via PR #3 (78 files changed); still running on MongoDB/Mongoose.",
      ]),
      limitations: Object.freeze([
        "No Electron desktop shell, multi-account switcher, recurring routines, or schedule-block timeline.",
        "Single-task focus sessions (multi-task sessions arrived in v0.4.0).",
      ]),
      upgradeNotes: Object.freeze([
        "Adds new Tasks, Goals, Notes, Settings, and Streak APIs over v0.2.0.",
      ]),
    }),
  }),
  Object.freeze({
    version: "0.2.0",
    tag: "v0.2.0",
    date: "2026-02-13",
    commitSha: "3477e2bd49fa969faf2889c50fbd447eef7979ec",
    shortSha: "3477e2b",
    previousVersion: "v0.1.0",
    commitRange: "79f3687..3477e2b",
    branchNote: "PR #2 (StreakUpdate)",
    releaseType: "minor",
    classification: "reconstructed",
    classificationLabel: "Reconstructed historical milestone",
    confidence: "high",
    published: false,
    isCurrentCandidate: false,
    onMain: true,
    summary:
      "Introduced habit streak tracking, a motivational quotes API integration, a dedicated today's insights endpoint, and an improved session autosave flow.",
    userSummary:
      "Added daily streaks, motivational quotes, and improved autosave.",
    userHighlights: Object.freeze([
      "Track daily focus streaks and today's insights",
      "More reliable automatic session saving",
    ]),
    highlights: Object.freeze([
      "Habit streak tracking backend logic and streak card UI",
      "Motivational quotes API integration",
      "Dedicated today's insights endpoint and improved autosave",
    ]),
    sections: Object.freeze({
      added: Object.freeze([
        "Streak tracking backend logic and streak card UI.",
        "Motivational quotes API integration.",
        "Dedicated backend route for today's insights.",
      ]),
      improved: Object.freeze([
        "Improved session autosave mechanism and streak card visual design.",
        "Revised project README with tech stack details.",
      ]),
      fixed: Object.freeze([
        "Fixed streak day rollover logic error and minor bug fix.",
      ]),
      technical: Object.freeze([
        "Integrated StreakUpdate branch via PR #2 (30 files changed).",
      ]),
      limitations: Object.freeze([
        "No planner, tasks, goals, notes, routines, or Electron desktop app.",
        "Legacy MongoDB backend (migrated to PostgreSQL in v1.0.0).",
      ]),
      upgradeNotes: Object.freeze([
        "Backward-compatible feature addition over v0.1.0.",
      ]),
    }),
  }),
  Object.freeze({
    version: "0.1.0",
    tag: "v0.1.0",
    date: "2025-11-02",
    commitSha: "79f36878cdf048bfe64f256cdfe1fa3afffcf360",
    shortSha: "79f3687",
    previousVersion: null,
    commitRange: "3e8b892..79f3687",
    branchNote: "Initial baseline on main",
    releaseType: "minor",
    classification: "reconstructed",
    classificationLabel: "Reconstructed historical milestone",
    confidence: "high",
    published: false,
    isCurrentCandidate: false,
    onMain: true,
    summary:
      "Initial full-stack MVP establishing Athena's core authentication, basic focus timer page, session persistence, role-based admin routes, and first dashboard structure.",
    userSummary:
      "First version of Athena with focus timer, session history, and dashboard.",
    userHighlights: Object.freeze([
      "Start and save focus sessions with a built-in timer",
      "View recent activity on the dashboard",
    ]),
    highlights: Object.freeze([
      "Frontend and backend project scaffold with login/authentication flow",
      "Initial Focus page, timer controls, and basic session persistence",
      "Role-based admin routes, services, and initial dashboard insight logic",
    ]),
    sections: Object.freeze({
      added: Object.freeze([
        "Basic frontend and backend project scaffold and login/authentication flow.",
        "Initial Focus page, timer controls, and basic session saving controller logic.",
        "Role-based system and initial admin routes, controllers, and services.",
        "Dashboard structure with automatic last-session fetch and initial backend insight calculation.",
      ]),
      improved: Object.freeze([
        "Incremental UI refinements and backend controller adjustments.",
      ]),
      fixed: Object.freeze([
        "Small correction in session controller and backend insight logic.",
      ]),
      security: Object.freeze([
        "Basic login and role-based route separation introduced.",
      ]),
      technical: Object.freeze([
        "backend/package.json initialized at 1.0.0; frontend/package.json initialized at 0.0.0.",
        "Original MongoDB/Mongoose backend prototype architecture.",
      ]),
      limitations: Object.freeze([
        "No streak system, planner, routines, tasks, goals, or rich notes.",
        "No Electron desktop app, multi-account support, or automated test suite.",
      ]),
      upgradeNotes: Object.freeze([
        "Initial reconstructed baseline commit.",
      ]),
    }),
  }),
]);

export const EXPECTED_VERSIONS = Object.freeze([
  "v2.2.0",
  "v2.1.1",
  "v2.1.0",
  "v2.0.0",
  "v1.1.0",
  "v1.0.0",
  "v0.5.0",
  "v0.4.1",
  "v0.4.0",
  "v0.3.0",
  "v0.2.0",
  "v0.1.0",
]);

export function getLatestRelease() {
  return RELEASE_MANIFEST[0] || null;
}

/**
 * Validates release manifest structural integrity and catches missing versions,
 * duplicate entries, invalid ISO dates, invalid commit SHAs, and invented release URLs.
 */
export function validateReleaseManifest(
  manifest = RELEASE_MANIFEST,
  expectedVersions = EXPECTED_VERSIONS
) {
  const errors = [];

  if (!Array.isArray(manifest)) {
    return { valid: false, errors: ["Manifest must be an array."] };
  }

  const seenTags = new Set();
  const seenVersions = new Set();
  const seenShas = new Set();
  const isoDatePattern = /^\d{4}-\d{2}-\d{2}$/;
  const shaPattern = /^[0-9a-f]{40}$/i;

  for (const entry of manifest) {
    if (!entry?.tag || !entry?.version) {
      errors.push("Entry missing required version or tag.");
      continue;
    }

    if (seenTags.has(entry.tag)) {
      errors.push(`Duplicate tag detected: ${entry.tag}`);
    }
    seenTags.add(entry.tag);

    if (seenVersions.has(entry.version)) {
      errors.push(`Duplicate version detected: ${entry.version}`);
    }
    seenVersions.add(entry.version);

    if (entry.commitSha) {
      if (!shaPattern.test(entry.commitSha)) {
        errors.push(`Invalid full commit SHA for ${entry.tag}: ${entry.commitSha}`);
      }
      if (seenShas.has(entry.commitSha)) {
        errors.push(`Duplicate commit SHA detected: ${entry.commitSha}`);
      }
      seenShas.add(entry.commitSha);
    } else {
      errors.push(`Missing commitSha for ${entry.tag}`);
    }

    if (!entry.date || !isoDatePattern.test(entry.date)) {
      errors.push(`Invalid ISO date for ${entry.tag}: ${entry.date}`);
    } else {
      const parsed = Date.parse(`${entry.date}T00:00:00Z`);
      if (Number.isNaN(parsed)) {
        errors.push(`Unparseable date for ${entry.tag}: ${entry.date}`);
      }
    }

    if (entry.classification !== "reconstructed") {
      errors.push(`Unexpected classification for ${entry.tag}: ${entry.classification}`);
    }

    if (entry.published !== false) {
      errors.push(`Entry ${entry.tag} must not be marked published before tagging.`);
    }

    if (!entry.summary || !Array.isArray(entry.highlights) || entry.highlights.length === 0) {
      errors.push(`Entry ${entry.tag} must include summary and highlights.`);
    }

    const serialized = JSON.stringify(entry);
    if (serialized.includes("/releases/tag/")) {
      errors.push(`Entry ${entry.tag} contains an invented GitHub release URL.`);
    }
  }

  for (const expectedTag of expectedVersions) {
    if (!seenTags.has(expectedTag)) {
      errors.push(`Missing expected version: ${expectedTag}`);
    }
  }

  // Ensure monotonic descending chronological order
  for (let i = 1; i < manifest.length; i += 1) {
    const prevDate = manifest[i - 1]?.date;
    const currDate = manifest[i]?.date;
    if (prevDate && currDate && prevDate < currDate) {
      errors.push(
        `Out-of-order dates: ${manifest[i - 1].tag} (${prevDate}) precedes ${manifest[i].tag} (${currDate}).`
      );
    }
  }

  return { valid: errors.length === 0, errors };
}

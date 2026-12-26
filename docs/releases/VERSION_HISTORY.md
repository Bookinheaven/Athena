# Athena — Historical Version Map

> **Transparency Notice:** No Git tags or GitHub Releases exist in this repository (`git tag --list` and `git ls-remote --tags origin` are both empty). Every version below is a **reconstructed historical milestone** derived retrospectively from actual Git history, Pull Request merges, and architectural boundaries. None of these versions should be represented as previously published releases.

---

## 1. Repository Inspection Summary

- **Remote:** `origin` → `https://github.com/Bookinheaven/Athena.git`
- **Current branch:** `dev` (`1886459`, synced with `origin/dev`)
- **`main` / `origin/main`:** `6f7fac0` (`Merge pull request #9 from Bookinheaven/dev`) — `dev` is `1` commit ahead of `main`
- **Unmerged branches (excluded from release history):** `origin/feature/ai`, `origin/refactor/fb`, `research/ai-model-v2`
- **Historical package metadata evidence:**
  - `frontend/package.json` remained `"0.0.0"` from initial frontend commit `d901d24` (2025-10-15) until release preparation.
  - `backend/package.json` was initialized at `"1.0.0"` in `35c10e6` (2025-10-31) and never bumped thereafter.
  - `frontend/src/config/branding.js` introduced hardcoded `version: "V0.1"` in `4ece71f` (2026-07-27) and switched to `VITE_APP_VERSION` fallback `"V0.1"` in `6a0e30f` (2026-12-04).

---

## 2. Reconstructed Version Timeline

| Proposed Version | Historical Commit | Commit Date | Previous Version | Release Scope | Evidence (Commits & Key Boundaries) | Classification | Confidence |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`v0.1.0`** | `79f36878cdf048bfe64f256cdfe1fa3afffcf360` (`79f3687`) | `2025-11-02` | — | Initial MVP: login system, role-based admin routes, basic focus page, session persistence, dashboard & initial insight logic | `3e8b892` → `79f3687` (`d901d24`, `39527cc`, `f4a12b3`, `4f5c7e3`, `d04dc9d`, `4d12dab`, `9614f9b`, `79f3687`) | Reconstructed historical milestone | High |
| **`v0.2.0`** | `3477e2bd49fa969faf2889c50fbd447eef7979ec` (`3477e2b`) | `2026-02-13` | `v0.1.0` | Streak system, motivational quotes API, today's insights route, improved session autosave | **PR #2** (`StreakUpdate`): `00706a1`, `a4245dc`, `93fed3b`, `92f6e84`, `a0c1076`, `37ae0b5`, `1be7aba`, `3477e2b` | Reconstructed historical milestone | High |
| **`v0.3.0`** | `ea717d635fc4de4efbe39e42399409c3ccb1754f` (`ea717d6`) | `2026-04-04` | `v0.2.0` | Session state machine & time engine, role-based layouts, Notes/Tasks/Goals models, UserService/settings APIs, streak APIs, TipTap notes, Planner UI & floating focus panels | **PR #3**: `9e01dfe`, `caafa19`, `6e70d73`, `7531c14`, `0ffa037`, `1bd4539`, `843b3d2`, `080ed35`, `fa796a3`, `4fb1da8`, `b02fa86`, `1772582`, `3deb19c`, `310f665`, `ea717d6` | Reconstructed historical milestone | High |
| **`v0.4.0`** | `18fc6f4852ab416e8b5f0204f837475e73d295b2` (`18fc6f4`) | `2026-07-29` | `v0.3.0` | Multi-task sessions, completion types, cancelled tasks, Planner overhaul, Electron desktop shell, multi-account support, keyboard shortcuts & theme customization | Merge `feature/planner-page`: `3489fe3`, `6df6284`, `1aa0f32`, `e56c877`, `4ece71f`, `41dc94d`, `18fc6f4` | Reconstructed historical milestone | High |
| **`v0.4.1`** | `52df16b0428004caec3ac3019a21cd42d2845dcf` (`52df16b`) | `2026-09-27` | `v0.4.0` | Backend env validation, Brevo email migration, streak/daily-stats refinement, admin session/error handling hardening | **PR #4** (`refactor/backend`): `76af2fd`, `fde6c8e`, `aa239b9`, `bb3a87e`, `7d2ddb3`, `52df16b` (29 files, +380/-283) | Reconstructed historical milestone | High |
| **`v0.5.0`** | `6fcd408aa2a84a8df52dc9ab84fc867d57abe655` (`6fcd408`) | `2026-10-05` | `v0.4.1` | Full FE/BE reorganization, scheduling & task tracking, portal container support, multi-task session outcomes, expanded product documentation | **PR #5** (`refactor/fe-be`): `42fe19b`, `16efba9`, `9986c2d`, `19d0165`, `f16ba1e`, `dc2d3fa`, `526dad3`, `d76fa2c`, `5646a9a`, `6fcd408` | Reconstructed historical milestone | Medium |
| **`v1.0.0`** | `455b6165d32c546b1c6e683a40ddfbabd9679d00` (`455b616`) | `2026-10-13` | `v0.5.0` | **MAJOR architecture migration:** Express 5, PostgreSQL, Drizzle ORM (replacing MongoDB/Mongoose), repository layer, `schedule_blocks`, deterministic adaptive target & capacity engines, task friction detection, session recovery prompt, enhanced admin console | **PR #6** (`feat/admin`): `c6ee118`, `9f49d63`, `68d7412`, `08b0656`, `b92805f`, `28fd5aa`, `455b616` | Reconstructed historical milestone | High |
| **`v1.1.0`** | `5f5b98f6ab90a8fa1ee269bc6f02de5d18e9f15c` (`5f5b98f`) | `2026-10-18` | `v1.0.0` | Recurring multi-step routines (daily/weekday, skip/unskip, timeline scheduling, step-level focus & review) and History V2 monthly KPIs | **PR #7** (`refactor/fb`): `6542180`, `46d53e1`, `96305a1`, `f312883`, `6c41234`, `e53e1e2`, `0409d36`, `821e61d`, `5f5b98f` | Reconstructed historical milestone | High |
| **`v2.0.0`** | `dcf0b25916f62e77b75c6053659cc87b8db448c0` (`dcf0b25`) | `2026-12-16` | `v1.1.0` | **MAJOR breaking auth, schema & platform overhaul:** opaque Redis sessions replacing JWT cookies, CSRF & `auth_sessions`, task estimation/completion (`refactor!`), task hierarchy (`refactor!`), behavioral advisories, adaptive shadow telemetry, timer render isolation, route code splitting, pause-reason persistence, Custom Workspace perf | **PR #8** (`dev` → `main`): `6a0e30f`, `46782cd`, `0e1ff51`, `7570725`, `b687bf4`, `6f5959c`, `55ffe2d`, `9e31090`, `fa85694`, `39ab8f2`, `eb288c1`, `6066828`, `ee5019b`, `c7559db`, `829dddd`, `69e0dee`, `32f2b43`, `dcf0b25` | Reconstructed historical milestone | High |
| **`v2.1.0`** | `6f7fac06c4030464f67d5896e20364125a432d39` (`6f7fac0`) | `2026-12-21` | `v2.0.0` | Today & Planner UX overhaul, 14-theme accessibility & Appearance Studio, Focus recovery hardening, multi-instance Custom Workspace + 4 clock themes + account-scoped PostgreSQL persistence (`0010`), unified Electron `40px` topbar & sidebar, Redis user presence/activity, Profile redesign, M0-A notes composite FKs (`0011`) & ownership hardening, refreshed README/docs | **PR #9** (`dev` → `main`): `d1c3a4e`, `909f589`, `fa1cea1`, `2905ea0`, `84ead25`, `14a0075`, `bd1b0c2`, `cbe6f68`, `e8b6224`, `4c6df9a`, `f89a13d`, `5ca199f`, `4665743`, `6f7fac0` | Reconstructed historical milestone | High |
| **`v2.1.1`** | `18864599386174a751aac2583793afb0542f83e7` (`1886459`) | `2026-12-21` | `v2.1.0` | M0-B data accuracy, timezone fallback & security closeout: actual elapsed focus/break durations, honest `session_task_outcome` accounting, 7-day `focusTrends`, `commitmentsPlanned` semantics, IANA schedule date fallback, removal of unscoped `scheduleBlockRepository.{findById,findByTaskId}` | `1886459` (currently on `dev`, `1` commit ahead of `main`) | Reconstructed historical milestone *(pending merge to `main`)* | High |
| **`v2.2.0`** | `ba609cb421d0f9b4c74ab6df4053e6dd820ba11b` (`ba609cb`) | `2026-12-26` | `v2.1.1` | Ask Athena read-only AI assistant (disabled by default, opt-in per account), deterministic activity summaries & Ollama native structured output, Electron IPC cancellation & logout reliability, unified sign-out & `ConfirmModal` accessibility, SignIn/SignUp correctness & full semantic theme migration | `c991203`, `00eeef3`, `ba609cb` (on `dev`) | Reconstructed historical milestone | High |

---

## 3. Why `v2.1.1` (Not `v1.0.0`) Is the Correct Current Version

1. **Two explicit breaking architectural generations exist in Git history:**
   - **`v1.0.0` (`455b616`, Oct 13, 2026):** Replaced MongoDB/Mongoose with Express 5, PostgreSQL, Drizzle ORM, and a repository layer (`08b0656`).
   - **`v2.0.0` (`dcf0b25`, Dec 16, 2026):** Contains three explicit Conventional Commit breaking-change commits (`refactor!` `7570725`, `6f5959c`, `9e31090`), replacing JWT cookies with opaque Redis sessions + CSRF and restructuring task estimation, completion, and hierarchy schemas.
2. **One major backward-compatible feature release followed `v2.0.0`:**
   - **`v2.1.0` (`6f7fac0`, Dec 21, 2026):** Shipped PR #9 (multi-instance Custom Workspace, 4 clock themes, PostgreSQL workspace persistence, live user presence, Appearance Studio, unified Electron topbar, Profile redesign, M0-A ownership FKs).
3. **One patch-level correctness release sits on `dev` HEAD:**
   - **`v2.1.1` (`1886459`, Dec 21, 2026):** Data accuracy fixes, timezone-aware schedule date fallback, and removal of unscoped schedule-block lookups — strictly backward-compatible fixes (patch increment).

---

## 4. Boundary Uncertainties & Exclusions

- **`v0.5.0` confidence (`Medium`):** PR #5 (`6fcd408`) contains extensive refactoring and feature additions across 379 files without a clean changelog, so minor internal reorganizations overlap with feature polish.
- **Unmerged commits excluded:**
  - `origin/feature/ai` (experimental Ollama planner + disconnected FastAPI v1)
  - `research/ai-model-v2` (offline Python RL/bandit simulation benchmarks)
  - `origin/refactor/fb` (stale pre-PR #7 remote ref)
- **Pre-`v0.1.0` scratch commits:** `3e8b892` (initial commit) through `79f3687` are grouped into `v0.1.0` rather than creating noisy `0.0.x` tags.
- **Branch note:** `v0.1.0` through `v2.1.0` are all reachable on `main` first-parent history (`6f7fac0`). `v2.1.1` (`1886459`) is on `dev` and should be merged into `main` before creating the annotated `v2.1.1` tag.

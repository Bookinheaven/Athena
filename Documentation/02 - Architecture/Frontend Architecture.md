# Frontend Architecture

The platform's frontend is constructed with React 19 and bundled via Vite. It enforces strict separation between visual presentation, business domain hooks, and route-persistent runtime services.

---

## Directory Organization & Feature Boundaries

The client code resides in `frontend/src/` organized into domain features:

```text
frontend/src/
├── app/                  # Application-level providers
├── components/           # Reusable design system (shadcn/ui, layout, desktop window controls)
├── contexts/             # Global contexts (AuthContext, ThemeContext, MultiAccountContext)
├── features/             # Domain feature modules
│   ├── admin/            # Administration views, user and session detail modals
│   ├── focus/            # Focus execution engine, runtime reducer, timer clock, workspaces
│   ├── history/          # Monthly calendar, day journal, routine outcomes, session breakdown
│   ├── planner/          # Date allocation, goals, tasks, routines, notes, timeline
│   ├── profile/          # User identity and credentials
│   ├── settings/         # Appearance, focus cadence, and audio/alert preferences
│   └── today/            # Command center view, adaptive targets, daily closeout
├── pages/                # Route entry components and top-level layouts
│   ├── layouts/          # UserLayout, AdminLayout, AuthLayout
│   └── user/             # Dashboard, FocusSession, Planner, History, Profile, Settings
├── services/             # HTTP client services (taskService, sessionService, streakService, etc.)
├── stores/               # Focused Zustand UI and planner view stores
└── styles/               # Design tokens, base CSS, theme stylesheets
```

---

## Layout Hierarchy & Route Persistence

The application keeps the **Focus execution runtime alive across route changes** by embedding `FocusProvider` at the `UserLayout` level:

```mermaid
graph TD
    App[App.jsx] --> Auth[AuthProvider]
    Auth --> Theme[ThemeProvider]
    Theme --> Multi[MultiAccountProvider]
    Multi --> Router[BrowserRouter / HashRouter]
    Router --> Protected[ProtectedRoute]
    Protected --> UserLayout[UserLayout.jsx]

    subgraph Persistent Domain
        UserLayout --> FocusProvider[FocusProvider]
        FocusProvider --> AppShell[AppShell Layout]
    end

    AppShell --> Outlet[React Router Outlet]
    Outlet -.-> P1[Today /dashboard]
    Outlet -.-> P2[Focus /focus-page]
    Outlet -.-> P3[Planner /planner]
    Outlet -.-> P4[History /sessions]
    Outlet -.-> P5[Settings /settings]
```

### Invariant Maintained
The active focus timer, drift-corrected timeout, pause calculations, and uncommitted autosave queue remain alive regardless of transitions between `/planner`, `/dashboard`, `/sessions`, `/profile`, or `/settings`.

---

## State Management Hierarchy

The platform uses specialized, ownership-driven state tiers instead of a monolithic global store:

```mermaid
graph TB
    subgraph Tier 1: Identity & Theme
        AuthCtx[AuthContext]
        ThemeCtx[ThemeContext]
        MultiCtx[MultiAccountContext]
    end

    subgraph Tier 2: Route-Persistent Execution
        FocusCtx[FocusContext / FocusActionsContext]
        Clock[WallClockTimer]
        Queue[PersistenceQueue]
    end

    subgraph Tier 3: Feature-Local Domain Hooks & Stores
        TodayHook[useTodayData]
        PlannerHook[usePlannerData / useRoutinesData / useTimelineData]
        HistoryHook[useDayHistory / useMonthlyHistory]
        Stores[uiStore / plannerStore]
    end

    subgraph Tier 4: Ephemeral UI State
        ModalState[Local Component State]
    end

    AuthCtx --> FocusCtx
    FocusCtx --> Clock
    FocusCtx --> Queue
```

1. **Identity & Theme (`AuthContext`, `MultiAccountContext`, `ThemeContext`):** Stabilized actions and memoized provider values. `MultiAccountContext` skips fetching while auth is still loading and coalesces concurrent refreshes.
2. **Execution Runtime (`FocusContext`, `FocusActionsContext`):** Governed by `focusReducer.js`, emitting explicit side effects executed by `useFocusRuntime.js`.
3. **Domain Hooks & Stores:** Encapsulate API fetching, stale-response guards, optimistic updates, error/retry states, and atomic Zustand selectors.
4. **Local Ephemeral State:** Strictly isolated inside components via standard React hooks.

---

## Design System & Theme Architecture

- **Tailwind CSS v4 + Base UI / shadcn:** Standardized semantic tokens (`bg-background`, `bg-card`, `bg-popover`, `bg-secondary`, `text-foreground`, `text-muted-foreground`, `bg-primary`, `text-success`, `text-warning`, `text-destructive`, `border-border`).
- **14 Theme Options (13 CSS Themes + System Default):** Theme preview metadata is extracted at build time through the Vite virtual module `virtual:theme-tokens` (`vite.config.js`), avoiding raw CSS duplication in JavaScript bundles.
- **Pre-paint Initialization & `color-scheme`:** Synchronous inline theme initialization in `index.html` pairs with `ThemeContext.jsx` to prevent light-theme flashes on load and update `color-scheme` across all 13 CSS stylesheets.
- **Reduced Motion & Fullscreen Portals:** Root `<MotionConfig reducedMotion="user">` in `App.jsx` pairs with `@media (prefers-reduced-motion: reduce)` rules in `styles/base.css`. `SelectContent`, `DialogContent`, and `DropdownMenuContent` support fullscreen container forwarding (`document.fullscreenElement`) so overlays remain visible inside fullscreen Focus mode.

---

## Implemented Architecture & Capabilities

### Shell, Navigation & Desktop Window Controls
- **Unified `40px` Topbar (`Topbar.jsx`):** Compact `h-10` frosted header (`bg-background/90 backdrop-blur-md`) featuring a semantic breadcrumb (including Settings sub-sections), inline `⌘K` Command Palette search trigger, theme selector button, account dropdown, and `@base-ui/react` `TooltipTrigger render={...}` tooltips.
- **Integrated Electron Window Controls (`WindowControls.jsx`, `Titlebar.jsx`):** In Electron desktop builds, Minimize (`—`), Maximize/Restore (`□`), and Close (`×`) controls sit flush inside `Topbar` alongside `WebkitAppRegion: "drag"` on the top bar and sidebar brand header. On unauthenticated/auth routes, `Titlebar` renders a slim theme-aware window bar (`--titlebar-height: 36px`); on authenticated routes `--titlebar-height` stays `0px`.
- **Fixed-Anchor Collapsible Sidebar (`Sidebar.jsx`):** Matches the `40px` top bar hairline and toggles cleanly between `232px` (expanded) and `60px` (collapsed). Constant `px-2.5` outer padding with a fixed `w-10` icon slot anchors every brand mark, nav icon, and avatar at the exact same horizontal position while text fades smoothly via `opacity`. The `Workspace` label collapses its vertical height (`h-5` → `h-0`) with zero dead gap, and the `System` label transitions into a compact hairline divider. Active items display a `3px` primary left indicator bar, `text-primary` icon, and `aria-current="page"`. The footer combines profile navigation with compact **Switch Account** and **Log out** actions.
- **Global Shortcuts & Command Palette (`GlobalShortcutsManager.jsx`, `useShortcuts.js`, `CommandPalette.jsx`):** Ref-backed shortcut handlers keep global `keydown` listeners attached cleanly across authenticated routes, protect browser shortcuts (`Cmd/Ctrl+R`, `Cmd/Ctrl+Z`) and editable fields (`.ProseMirror`, inputs, selects), and support keyboard navigation across filtered palette commands.

### Code Splitting & Performance
- **Route-Level Lazy Loading (`App.jsx`, `RouteFallback.jsx`):** All 7 authenticated routes (`UserDashboard`, `Planner`, `FocusSession`, `SessionHistory`, `Settings`, `Profile`, `AdminDashboard`) and `ThemeSelectorModal` load on demand with theme-aware loading fallbacks and `LazyRouteErrorBoundary` recovery. `UserLayout` imports `FocusContext` directly so TipTap/ProseMirror and Focus UI stay isolated from the initial entry bundle.
- **Bundle Footprint:** Initial JS entry builds around ~`751 kB` raw / ~`235 kB` gzip with feature routes and TipTap/ProseMirror split into on-demand chunks.
- **Atomic Store Subscriptions:** `Sidebar`, `Topbar`, `MobileNav`, `Planner`, and `TimelineView` select individual Zustand slices so unrelated state changes do not trigger re-renders.
- **Efficient Data Lookups & List Memoization:**
  - `buildExcludedDecomposedParentIds` (`taskHierarchy.js`) replaces nested array scans with `Set`-backed $O(1)$ hierarchy lookups across Today and Planner.
  - `noteTextUtils.js` provides shared HTML-to-text extraction and incremental `title`/`content`-keyed search indexing (skipping embedded `data:` base64 image payloads).
  - `TodayTaskItem`, `TodayRoutineItem`, `ScheduleBlockItem`, `RoutineCard`, and `MonthlyCalendar` are memoized to avoid unnecessary sibling re-renders.

### Focus Runtime, Workspaces & Clock Customization
- **Shared Drift-Corrected Timer Channel (`useFocusTimer.js`):** Uses a `WeakMap`-backed subscription channel keyed by `timerRef` so multiple mounted timer/metrics consumers share one integer-second-aligned `setTimeout` scheduler and one set of `visibilitychange`/`focus`/`pageshow` listeners with zero continuous `requestAnimationFrame` polling. `FocusHeader` uses a minute-boundary `setTimeout` clock.
- **Segment Completion & Recovery (`useFocusRuntime.js`, `focusReducer.js`, `PersistenceQueue`):** Millisecond-exact completion scheduling with early-jitter guards, sequential retry-aware `PersistenceQueue` flushing with `COMPLETE_FAILED` recovery, `settings.skipBreaks` support in `createSegments`, manual start-break preserving completed segment history, safe skip-break across `READY`/`RUNNING`/`PAUSED` states, reload recovery distinguishing recovered pauses from user pauses, and `EVENTS.SET_PAUSE_REASON` persistence via `mergeSessionPausesInTx`.
- **Three Workspace Modes (with Fullscreen Parity):**
  - **Standard:** Balanced timer, task card, transport controls, and collapsible drawers.
  - **Zen:** Minimalist countdown and current task focus view.
  - **Custom (`CustomWorkspace.jsx`, `componentRegistry.js`, `workspaceSchema.js`, `layoutEngine.js`):** Full-width, registry-driven multi-instance workspace with user-scoped `localStorage` persistence (`focus_custom_workspace_v4`, `WORKSPACE_SCHEMA_VERSION = 1`), deterministic legacy v3 migration, and `maxInstances` limits (`checklist: 4`, `notes: 4`, `timer: 2`, `stats: 2`, and `1` for `task`, `controls`, `progress`, `distractions`, `motivation`). Locked widgets default to borderless/transparent placement (`surfaceStyle: "transparent"`, `borderStyle: "none"`) with edit-mode-only toolbar chrome and dynamic screen-fit/expanding canvas height. Desktop dragging/resizing uses `requestAnimationFrame`-coalesced preview transforms, snapped-cell collision deduplication, debounced saves, and `anchorX`/`referenceWidth` responsive alignment so positions remain consistent across fullscreen and restored window widths. In Custom mode, `FocusHeader` hides the top-bar Quotes, Tasks, and Notes drawer toggles so users control those directly as workspace widgets.
- **Clock Themes & Visual Timer Customizer (`timerClockThemes.jsx`, `ClockThemePicker.jsx`, `TimerConfigPanel.jsx`):**
  - Four distinct semantic-token clock faces (`classic`, `digital`, `minimal`, `segmented`) synchronized to the same runtime and displaying **`Done`** instead of `00:00` when completed.
  - `ClockThemePicker` renders a compact 2×2 `role="radiogroup"` grid using the real `ClockFace` renderer in static `previewMode` (`24:35` fixed sample, zero hooks, zero timers, keyboard arrow/Home/End navigation, and non-color selection indicators).
  - `WidgetConfigDialog` renders a dedicated two-column **Configure Timer Countdown** studio when configuring `timer` instances (leaving all other 8 widget dialogs in the standard form layout): live hero `ClockFace` preview with local `Focus`/`Paused`/`Break`/`Done` state switcher, `ClockThemePicker`, `Dial size` segmented control, `Show progress ring/track` switch, `Countdown`/`Fill` visual choice cards, compact range sliders for `Ring thickness`, `Glow intensity`, and `Glow spread` with progressive disclosure, display-option switches, and a collapsed-by-default **Widget Frame & Spacing** section forwarding `portalContainer` for fullscreen safety. Invalid stored or imported `clockTheme` values fall back safely to `classic`.
- **Transition Feedback & Context Unity (`utils/transitionFeedback.js`, `utils/sessionContext.js`):** Deduplicated segment completion audio (`/focus_ended.wav`, `/break_ended.wav`) with autoplay-rejection safety, opt-in permission-aware browser notifications, and authoritative runtime-first routine/schedule title resolution across all workspace modes.

### Today Dashboard
- **Information Hierarchy:** `TodayHeader` surfaces `New Task` (scroll + focus inline quick-add) and always-available `Wrap Up Today` (`DailyCloseoutModal`). `DayAtAGlance` consolidates remaining workload estimates and session reflections without double-counting tasks and routines.
- **Execution Ergonomics:** `NextAction` normalizes goal references (`buildGoalsMap`/`resolveGoalObject`), shows parent context, duration, and priority, and provides `Start Focus` alongside `Mark Done` (preserving `TaskHierarchyConfirmDialog` and optimistic rollback). `TodayWork` groups active tasks ahead of a collapsible `"Completed today (N)"` section, and `TodayTaskItem` offers `Unplan from Today` and `Open in Planner` actions in a menu.
- **Adaptive Targets & Partial Errors:** `DailyProgress` compacts adaptive recommendations behind an expandable `Adjust` control while keeping `Accept`/`Dismiss` immediately accessible. `useTodayData` distinguishes essential (`tasks`) from optional resources so failures surface explicit `isUnavailable`/`refreshError` and retry controls instead of empty data, while origin-tagged `APP_EVENTS.TASKS_CHANGED` coalescing prevents duplicate self-reloads.

### Planner & Timeline
- **Shell & Navigation (`Planner.jsx`, `PlannerHeader.jsx`, `plannerStore.js`):** Shared `max-w-[1440px]` responsive container, WAI-ARIA `tablist` keyboard navigation, a single contextual primary creation CTA per tab, URL deep-link sync (`/planner?tab=...&taskId=...&goalId=...&noteId=...`), per-tab preserved search/filter/scroll state, viewport-bounded internal scrolling panes, and `ConfirmModal` guards for permanent task, goal, and note deletions (with HTTP `409` handling).
- **Tasks (`TasksView.jsx`, `TaskModal.jsx`, `TaskBreakdownModal.jsx`, `DurationModal.jsx`):** Defaults to the `active` filter without leaking completed subtasks, provides a viewport-bounded desktop inspector and mobile/tablet `Sheet` drawer, responsive bulk actions with `Promise.allSettled` rollback and HTTP `409 UNFINISHED_SUBTASKS` confirmation, and narrow hierarchy/friction fetch signatures.
- **Goals (`GoalsView.jsx`, `GoalModal.jsx`, `goalUtils.js`):** Timezone-safe dates, `All`/`Active`/`Completed` filters, honest `"No tasks yet"` progress handling, linked routines section, inline quick-add task creation, and named `aria-pressed` color swatches.
- **Routines (`RoutinesView.jsx`, `RoutineCard.jsx`, `RoutineModal.jsx`, `useRoutinesData.js`):** `Active`/`Paused`/`Archived`/`All` filter tabs, search across routine/step/goal names, user-scoped SWR caching, compact overflow menus, stable `localKey` step identity with `Alt+ArrowUp`/`ArrowDown` keyboard reordering, duration validation, and `Match Steps` total sync.
- **Notes (`NotesView.jsx`, `NoteEditor.jsx`, `NoteModal.jsx`):** Pinned/All Notes separation, TipTap rich-text editing across both inline editor and modal, sticky formatting toolbar with focus preservation (`onMouseDown`) and Undo/Redo, validated safe image insertion (`http:`/`https:`/`data:image/*`, 2 MB upload cap) with alt-text/remove bar, explicit pin/save status with Retry, and delete-vs-autosave coordination blocking stale unmount/late `PATCH` writes.
- **Timeline (`TimelineView.jsx`, `TimelineGrid.jsx`, `ScheduleBlockItem.jsx`, `UnscheduledTasks.jsx`, `useTimelineData.js`):** Contextual empty-slot scheduling dialog (**Existing Task**, **Routine**, **New Task & Block** with idempotent `pendingCreatedTask` retry), Pointer-Event block resizing with local preview and single commit on release, `06:00–24:00` day-boundary and sibling overlap clamping, compact offscreen drag previews, current-time indicator layered beneath opaque blocks, accessible short-block (`15m`) resize handles, explicit `Skipped` status badges, `lg:hidden` tablet view switcher, and touch-visible reschedule controls.

### History
- **Independent Resource Caches (`useDayHistory.js`, `useMonthlyHistory.js`):** Separately cached `dayOccurrencesCache`, `daySessionsCache`, and `dayRoutinesCache` (30s TTLs, account-isolated, evicted via `registerTransientCacheCleaner`) ensure session pagination or filters never refetch task or routine occurrences.
- **Honest Empty & Partial-Error States:** Monthly KPIs show skeletons while loading and `—` placeholders on failure; `"Neutral Day"` renders only when monthly, occurrence, session, and routine data all confirm zero commitments; `plan_no_sessions` (`"No Sessions Executed"`) and `future_unplanned` (`"Nothing Scheduled Yet"`) cover planned and future days accurately.
- **Routine Outcomes & Session Breakdown (`RoutineOccurrenceList.jsx`, `SessionHistoryList.jsx`, `HistoryFilters.jsx`, `MonthlyCalendar.jsx`):** Displays daily routine outcomes alongside tasks and sessions, expandable native `<button>` rows (`aria-expanded`/`aria-controls`) showing pause count/duration, pause event logs, deduplicated multi-task allocations, and distinct reflection/distraction/notes blocks, themed dropdown filters, and keyboard/adjacent-month calendar navigation.

### Settings, Streaks & Admin
- **Settings (`Settings.jsx`, `SettingsLayout.jsx`, `AppearanceSettings.jsx`, `FocusSettings.jsx`, `NotificationSettings.jsx`):** `max-w-6xl` layout with sticky semantic category navigation (`aria-current="page"`). `AppearanceSettings` renders an accessible 3-column theme grid with semantic status badges and swatch bars. `FocusSettings` decouples custom duration typing from `5–240` minute validation, awaits backend persistence with accurate `Saving`/`Saved`/`Error` + `Retry` states, and cross-links to **Audio & Alerts** instead of duplicating sound toggles. `NotificationSettings` manages sound cues and permission-aware desktop notifications.
- **Streak Read Consistency (`backend/controllers/streakController.js`, `backend/services/streakService.js`):** Both `GET /streak/summary` (Dashboard) and `GET /streak/:type` (Focus header and other field lookups for `currentStreak`, `longestStreak`, `lastCountedDate`) project live timezone-aware rollover state through `_projectSummaryReadView` (read-only, zero DB writes) so Dashboard and Focus always display the same streak count.
- **Admin (`SessionDetailModal.jsx`, `UserDetailModal.jsx`, `admin/utils/formatters.js`):** Normalizes string, array, empty, and malformed `session.notes`, `session.todos`, duration, feedback, and timestamp payloads so detail views render reliably without crashes.

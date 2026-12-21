# Testing

Athena maintains automated unit, integration, security, and performance suites across both the Express/PostgreSQL backend (`node --test`) and React/Electron frontend (`vitest`).

---

## Backend Test Suites (`cd backend && npm test`)

Executed via Node's native test runner (`node --test tests/**/*.test.js`, **29 suites**):

- **Authentication, Security & Ownership:**
  - `tests/sessionAuthHttp.test.js`, `tests/sessionFoundation.test.js`, `tests/otp.test.js`, `tests/rateLimiter.test.js`, `tests/upstashAdapter.test.js`
  - `tests/m0aDataOwnership.test.js` (Task Occurrence IDOR, Notes composite FKs & column-level `ON DELETE SET NULL`, schedule-block ownership, explicit `routineOccurrenceRepository.findById` contract)
- **Focus Sessions, Tasks & Hierarchies:**
  - `tests/sessionConcurrency.test.js`, `tests/sessionEngine.test.js`, `tests/sessionRepositoryOptimization.test.js`, `tests/pauseReasonPersistence.test.js`, `tests/focusAccountingTelemetry.test.js`
  - `tests/taskHierarchyFoundation.test.js`, `tests/taskHierarchyLifecycle.test.js`, `tests/taskEstimationCompletion.test.js`
- **Workspace, Streaks, Advisories & Adaptive Telemetry:**
  - `tests/workspacePersistence.test.js` (account-scoped `user_workspace_layouts` schema, optimistic revision concurrency, Zod limits, isolation)
  - `tests/streakIncremental.test.js`, `tests/behavioralAdvisories.test.js`, `tests/adaptiveTelemetry.test.js`, `tests/shadowEvaluation.test.js`, `tests/telemetryHygiene.test.js`
- **Insights, Presence, Admin & Infra:**
  - `tests/sessionTodayInsights.test.js`, `tests/sessionInsightsAnalytics.test.js`, `tests/presenceService.test.js`
  - `tests/adminController.test.js`, `tests/adminUserPagination.test.js`, `tests/app.test.js`, `tests/env.test.js`, `tests/getQuotesAPI.test.js`, `tests/httpError.test.js`

---

## Frontend Test Suites (`cd frontend && npm test`)

Executed via Vitest (`vitest run`, **55 test files**):

- **Auth, Electron & Transport:** `services/__tests__/authFlow.test.jsx`, `services/__tests__/requestService.test.js`, `electron/__tests__/authBroker.test.js`
- **Today Dashboard:** `adaptiveRecommendation.test.jsx`, `batch1_2c_today_and_planner_reliability.test.jsx`, `batchP1a_visual_and_a11y.test.jsx`, `batchP1b_layout_and_summary.test.jsx`, `batchP1c_ergonomics_and_actions.test.jsx`
- **Planner, Tasks, Goals, Routines, Notes & Timeline:** `batch2_5_data_and_lists_perf.test.jsx`, `batch3_2_planner_and_history_ux.test.jsx`, `batchP2a_shell_header_theme_safety.test.jsx`, `batchP2b1_tasks_ux.test.jsx`, `batchP2b2_goals_ux.test.jsx`, `batchP2c1_routines_ux.test.jsx`, `batchP2c2_notes_ux.test.jsx`, `batchP2d_timeline_ux.test.jsx`, `completedTaskScheduling.test.jsx`, `notesDataIntegrity.test.jsx`, `persistentAdvisories.test.jsx`, `taskHierarchyUi.test.jsx`, `timelineBlockResize.test.jsx`, `timelineUiAndSlotDialog.test.jsx`
- **Focus Runtime, Workspaces & Clock Themes:** `batch2_4_custom_workspace_perf.test.jsx`, `batchCW1_registry_and_multi_instance.test.jsx`, `batchCW1_1_responsive_positions.test.jsx`, `batchCW2_instance_configuration.test.jsx`, `batchCW3_workspace_persistence.test.jsx`, `batchCW_fullscreen_parity.test.jsx`, `batchF1a_break_and_recovery.test.jsx`, `batchF1b_tasks_review_and_context.test.jsx`, `batchF2a_workspace_interaction.test.jsx`, `clockAppearanceSettings.test.jsx`, `focusPreferenceAndEstimates.test.jsx`, `focusSettingsSync.test.jsx`, `focusTimerBatch2_1.test.jsx`, `focusTimerPerformance.test.jsx`, `persistenceQueueAndRecovery.test.js`, `timerClockThemes.test.jsx`
- **History, Settings, Admin & Core Shell:** `cacheIsolation.test.jsx`, `historyView.test.jsx`, `batchH1_history_reliability.test.jsx`, `batchH2_history_accessibility_theme.test.jsx`, `batchH3_history_routine_and_breakdown.test.jsx`, `batch1_2b_modals_and_settings.test.jsx`, `usersPagination.test.jsx`, `sessionDetailModalNotes.test.jsx`, `activityAndMetrics.test.jsx`, `themes.test.js`, `branding.test.js`, `batch1_1_shortcuts_and_theme.test.js`, `batch1_4a_theme_tokens.test.jsx`, `batch1_4b_motion_and_fullscreen.test.jsx`, `batch2_2_context_and_store.test.jsx`, `batch2_3_code_splitting.test.jsx`

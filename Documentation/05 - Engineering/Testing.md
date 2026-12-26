# Testing

Athena maintains automated unit, integration, security, and performance suites across both the Express/PostgreSQL backend (`node --test`) and React/Electron frontend (`vitest`).

---

## Backend Test Suites (`cd backend && npm test`)

Executed via Node's native test runner (`node --test tests/**/*.test.js`, **29 suites**):

- **Authentication, Security & Ownership:**
  - `tests/sessionAuthHttp.test.js`, `tests/sessionFoundation.test.js`, `tests/otp.test.js`, `tests/rateLimiter.test.js`, `tests/upstashAdapter.test.js`
  - `tests/dataOwnershipSecurity.test.js` (Task Occurrence IDOR, Notes composite FKs & column-level `ON DELETE SET NULL`, schedule-block ownership, explicit `routineOccurrenceRepository.findById` contract)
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
- **Today Dashboard:** `adaptiveRecommendation.test.jsx`, `todayAndPlannerReliability.test.jsx`, `todayVisualAndAccessibility.test.jsx`, `todayLayoutAndSummary.test.jsx`, `todayErgonomicsAndActions.test.jsx`
- **Planner, Tasks, Goals, Routines, Notes & Timeline:** `plannerDataAndListPerformance.test.jsx`, `plannerAndHistoryInteractions.test.jsx`, `plannerShellHeaderAndSafety.test.jsx`, `plannerTasksUx.test.jsx`, `plannerGoalsUx.test.jsx`, `plannerRoutinesUx.test.jsx`, `plannerNotesUx.test.jsx`, `plannerTimelineUx.test.jsx`, `completedTaskScheduling.test.jsx`, `notesDataIntegrity.test.jsx`, `persistentAdvisories.test.jsx`, `taskHierarchyUi.test.jsx`, `timelineBlockResize.test.jsx`, `timelineUiAndSlotDialog.test.jsx`
- **Focus Runtime, Workspaces & Clock Themes:** `customWorkspaceDragPerformance.test.jsx`, `customWorkspaceRegistry.test.jsx`, `customWorkspaceResponsivePositions.test.jsx`, `customWorkspaceInstanceConfig.test.jsx`, `customWorkspacePersistence.test.jsx`, `customWorkspaceFullscreenParity.test.jsx`, `focusBreakLifecycleAndRecovery.test.jsx`, `focusTasksReviewAndContext.test.jsx`, `focusWorkspaceResponsiveness.test.jsx`, `clockAppearanceSettings.test.jsx`, `focusPreferenceAndEstimates.test.jsx`, `focusSettingsSync.test.jsx`, `focusTimerBoundaryAndSync.test.jsx`, `focusTimerPerformance.test.jsx`, `persistenceQueueAndRecovery.test.js`, `timerClockThemes.test.jsx`
- **History, Settings, Admin & Core Shell:** `cacheIsolation.test.jsx`, `historyView.test.jsx`, `historyDataReliability.test.jsx`, `historyAccessibilityAndTheme.test.jsx`, `historyRoutineAndBreakdown.test.jsx`, `modalsAndSettingsReliability.test.jsx`, `usersPagination.test.jsx`, `sessionDetailModalNotes.test.jsx`, `activityAndMetrics.test.jsx`, `themes.test.js`, `branding.test.js`, `shortcutsAndThemeToggle.test.js`, `themeTokensAndInit.test.jsx`, `reducedMotionAndFullscreen.test.jsx`, `contextAndStoreOptimization.test.jsx`, `codeSplittingAndLazyRoutes.test.jsx`

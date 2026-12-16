# Testing

The platform maintains automated unit and integration test suites across both the Express/PostgreSQL backend (`node --test`) and React/Electron frontend (`vitest`).

---

## Backend Test Suites (`cd backend && npm test`)

Executed via Node's native test runner (`node --test tests/**/*.test.js`), covering:
- **PostgreSQL & Redis Integration Suites:**
  - `tests/sessionFoundation.test.js`, `tests/sessionConcurrency.test.js`, `tests/sessionEngine.test.js`, `tests/sessionRepositoryOptimization.test.js`
  - `tests/streakIncremental.test.js`, `tests/streakHelpers.test.js`
  - `tests/adaptiveTelemetry.test.js`, `tests/shadowEvaluation.test.js`
  - `tests/sessionAuthHttp.test.js`, `tests/otp.test.js`, `tests/rateLimiter.test.js`, `tests/upstashAdapter.test.js`
- **Timezone, Analytics, Config & Admin Tests:**
  - `tests/sessionTodayInsights.test.js`, `tests/sessionInsightsAnalytics.test.js`
  - `tests/adminController.test.js`, `tests/adminUserPagination.test.js`, `tests/app.test.js`, `tests/env.test.js`, `tests/getQuotesAPI.test.js`, `tests/httpError.test.js`

---

## Frontend Test Suites (`cd frontend && npm test`)

Executed via Vitest (`vitest run`), covering:
- **Auth & Request Client:** `services/__tests__/authFlow.test.jsx`, `services/__tests__/requestService.test.js`, `electron/__tests__/authBroker.test.js`
- **History & Cache Isolation:** `src/features/history/__tests__/cacheIsolation.test.jsx`, `src/features/history/__tests__/historyView.test.jsx`
- **Today Adaptive UI & Routines:** `src/features/today/__tests__/adaptiveRecommendation.test.jsx`, `src/features/today/__tests__/TodayRoutineItem.test.jsx`
- **Admin, Config & Themes:** `src/features/admin/__tests__/usersPagination.test.jsx`, `src/config/__tests__/branding.test.js`, `src/styles/themes/__tests__/themes.test.js`

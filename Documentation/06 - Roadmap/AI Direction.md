# AI Direction

the platform's AI strategy is grounded in adaptive systems engineering rather than conversational novelty.

---

## What Platform AI Is NOT

The platform will **not** build:
- A generic conversational chatbot in the corner of the screen.
- Hallucinating agents that generate fake tasks.
- Unsupervised autonomous actions that mutate user schedules without confirmation.

---

## What Platform AI IS

the platform's artificial intelligence will operate as an **observant, adaptive co-pilot** focused on structural planning and burnout defense:

```mermaid
graph TD
    History[Clean Historical Telemetry] --> Engine[Platform Adaptive Engine]
    Engine --> Advise1[Adaptive Daily Targets: Auto-adjusting minutes based on fatigue]
    Engine --> Advise2[Capacity Warnings: Alerting when a day is mathematically overbooked]
    Engine --> Advise3[Optimal Focus Scheduling: Recommending peak-hour blocks]
    Engine --> Advise4[Task Splitting: Suggesting breakdown for tasks with repeated pauses]
```

### 1. Dynamic Daily Targets
- Automatically scaling daily focus targets up when consistency is high, and gently dialing targets down when repeated red days or freeze usage indicate unsustainable load (`backend/utils/targetEngine.js` & `backend/utils/shadowTargetEngine.js`).

### 2. Workload & Capacity Warnings
- Detecting overbooked days before work begins:
  $$\sum \text{Scheduled Durations} > \text{Historical Max Daily Capacity}$$
- Warning the user during morning planning in [[Today]] rather than letting them experience inevitable failure at 11:00 PM.

### 3. Task Avoidance Detection
- Identifying tasks that have been repeatedly planned and rescheduled without active focus time. Prompting the user with non-judgmental interventions: *"This task has been rescheduled 4 times. Would you like to break it into smaller subtasks or move it to Later?"*

---

## Current Production vs. Experimental AI Status

- **Implemented Deterministic Intelligence (`dev` branch):**
  - Dynamic Daily Targets + Shadow Telemetry (`targetEngine.js`, `shadowTargetEngine.js`, `adaptive_recommendations`, `adaptive_shadow_recommendations`)
  - 14-Day Rolling Capacity & Overload Warnings (`capacityEngine.js` via `GET /api/schedule-block/capacity`)
  - Repeated-Deferral Task Friction Detection (`taskFrictionEngine.js` via `GET /api/task/:id/friction`)
  - Timezone-Aware Session Insights & Productivity Scoring (`generateInsights.js` via `GET /api/session/insights`)
- **Experimental / Unmerged Prototypes:** FastAPI reinforcement learning (`ai_service/`) and LLM schedule planning prototypes (`backend/services/ai/*`) reside on unmerged feature/research branches (`origin/feature/ai`, `research/ai-model-v2`) pending offline shadow evaluation and safety readiness.

# Planner

The Planner (`/planner`) is the platform's central organization and date-triage workstation. It allows users to manage unassigned tasks, schedule work across upcoming days, and access scratchpad notes.

---

## Architecture & Views

Planner (`max-w-[1440px]` responsive workspace shell) organizes work into six accessible tabs via WAI-ARIA `tablist`/`tab` navigation (`ArrowLeft`/`ArrowRight`/`Home`/`End`) with one contextual header primary CTA per tab and viewport-bounded internal scroll containers across lists/editors:
1. **Today (`today`):** Triage today's committed work alongside the scrollable task inventory (`New Task`).
2. **Timeline (`timeline`):** Daily `06:00–24:00` calendar grid (`TimelineView.jsx`, `TimelineGrid.jsx`, `ScheduleBlockItem.jsx`, `UnscheduledTasks.jsx`, `useTimelineData.js`) with `lg:hidden` tablet/mobile view switching, explicit error/retry states, boundary-clamped & overlap-safe drops/resizes/quick-schedules, idempotent new-task + block retry on partial failure, late-day slot duration clamping (`23:15 -> 45m`), `<45m` bottom resize handles at exact `15m` height precision, explicit `"Skipped"` status badges, and touch-accessible actions + Reschedule dialog (`New Task`).
3. **Tasks (`tasks`):** Master-detail task hierarchy organizer (`TasksView.jsx`, `taskHierarchy.js`) defaulting to `Active` tasks (`plannerStore.taskFilter = "active"`), with strict `All`/`Active`/`Completed`/`Today` hierarchy filtering, search, priority/goal filters, sort, subtasks, breakdown validation, bounded scrollable task list, viewport-bounded sticky desktop inspector + mobile/tablet detail `Sheet`, and responsive batch triage handling partial failures and HTTP `409 UNFINISHED_SUBTASKS` parent confirmations (`New Task`).
4. **Routines (`routines`):** Recurring routine templates and step checklists (`RoutinesView.jsx`, `RoutineCard.jsx`, `RoutineModal.jsx`, `useRoutinesData.js`, `routineUtils.js`) inside a viewport-bounded scroll grid with `Active`/`Paused`/`Archived`/`All` filter tabs, routine/step/linked-goal search, overflow action menu, conditional recurrence schedule badges, stable `localKey` + `Alt+ArrowUp`/`ArrowDown` step reordering, real step-title & duration validation, and `Match Steps` total synchronization (`New Routine`).
5. **Goals (`goals`):** Long-term project outcomes (`GoalsView.jsx`, `GoalModal.jsx`, `goalUtils.js`) with scrollable grid and detail sections, `All`/`Active`/`Completed` filters, search persisted in `plannerStore`, timezone-safe start/due dates (sending explicit `null` on clear and validating `dueDate >= startDate`), honest `"No tasks yet"` vs completion progress, remaining effort estimates, inline quick-add task creation, and linked routines display (`New Goal`).
6. **Notes (`notes`):** Full-page TipTap rich-text scratchpad and documentation repository (`NotesView.jsx`, `NoteEditor.jsx`, `NoteModal.jsx`) with viewport-matched scrollable `Pinned` and `All Notes` list + editor panels, goal/task-aware incremental HTML search indexing, sticky toolbar + `74ch` writing measure, explicit pin/autosave status feedback, delete-vs-autosave race suppression, and validated URL/upload/paste/drop image & alt-text management (`New Note`).

### Deep Links & Safety Boundaries
- Supports `/planner?tab=tasks&taskId=...`, `?goalId=...`, `?noteId=...`, and `?date=...` deep-linking with reload persistence and graceful fallback when IDs do not match loaded records.
- Switching user accounts resets open Planner modal states and temporary entity selections belonging to the previous user.
- Irreversible deletions (tasks, goals, notes) require explicit confirmation via `ConfirmModal`; HTTP `409` conflicts on tasks with subtasks or focus session history offer **Cancel Task Instead** while preserving historical records. Reversible actions (removing from Today, cancelling tasks, archiving routines) remain lightweight.

---

## Planning Mechanisms

### 1. Date Allocation
- Users assign tasks to dates by setting `Task.plannedDate`.
- Dropping a task into "Today" sets `plannedDate = startOfToday()`.
- Dropping a task into a future date updates `plannedDate` accordingly.
- Clearing the date removes `plannedDate`, returning the task to the unscheduled backlog / inbox.

### 2. Task Launch Flow
- When launching Focus from Planner, the user can click the task's Focus action.
- Opens `DurationModal`, allowing custom focus duration selection (e.g. 25m, 45m, 60m).
- On confirm, navigates to `/focus-page` with:
  ```javascript
  {
    taskIds: [task._id],
    title: task.title,
    source: "planner",
    plannedDuration: selectedDurationSeconds,
  }
  ```
- **Invariant:** The selected duration directly configures the [[Focus Runtime]], superseding any previously active or default session duration.

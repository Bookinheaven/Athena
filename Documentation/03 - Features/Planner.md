# Planner

The Planner (`/planner`) is the platform's central organization and date-triage workstation. It allows users to manage unassigned tasks, schedule work across upcoming days, and access scratchpad notes.

---

## Architecture & Views

Planner (`max-w-[1440px]` responsive workspace shell) organizes work into six accessible tabs via WAI-ARIA `tablist`/`tab` navigation (`ArrowLeft`/`ArrowRight`/`Home`/`End`) with one contextual header primary CTA per tab:
1. **Today (`today`):** Triage today's committed work alongside the task inventory (`New Task`).
2. **Timeline (`timeline`):** Calendar grid allocating explicit clock intervals ([[Timeline]], `New Task`).
3. **Tasks (`tasks`):** Master-detail task hierarchy organizer with search, priority/goal filters, sort, subtasks, and batch triage (`New Task`).
4. **Routines (`routines`):** Recurring routine templates and step checklists (`New Routine`).
5. **Goals (`goals`):** Long-term project outcomes with progress tracking (`New Goal`).
6. **Notes (`notes`):** Full-page TipTap rich-text scratchpad and documentation repository ([[Notes]], `New Note`).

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

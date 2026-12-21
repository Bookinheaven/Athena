import { useMemo, useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Plus, ArrowRight, ChevronDown, ChevronRight, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button.jsx";
import { Badge } from "@/components/ui/badge.jsx";
import { Input } from "@/components/ui/input.jsx";
import TodayTaskItem from "./TodayTaskItem.jsx";
import { PLACEHOLDERS } from "@/constants/placeholders.js";
import { buildTaskMap, getParentTitle } from "../../planner/utils/taskHierarchy.js";
import { buildGoalsMap, resolveGoalObject } from "../utils/daySummary.js";

const QUICK_ADD_PRIORITIES = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
];

const QUICK_ADD_ESTIMATES = [
  { value: null, label: "No est." },
  { value: 15, label: "15m" },
  { value: 25, label: "25m" },
  { value: 45, label: "45m" },
];

export default function TodayWork({
  tasks = [],
  allTasks = null,
  completedTasks = [],
  goals = [],
  onToggleStatus,
  onStartFocus,
  onUnplanTask = null,
  onOpenInPlanner = null,
  onQuickAddTask,
  isAddingTask,
  setIsAddingTask,
  quickAddFocusNonce = 0,
  hasRoutines = false,
  className = "",
}) {
  const navigate = useNavigate();
  const [newTaskTitle, setNewTaskTitle] = useState("");
  const [newTaskPriority, setNewTaskPriority] = useState("medium");
  const [newTaskEstimate, setNewTaskEstimate] = useState(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [completedToggleOverride, setCompletedToggleOverride] = useState(null);
  const quickAddFormRef = useRef(null);
  const quickAddInputRef = useRef(null);

  useEffect(() => {
    if (!isAddingTask || quickAddFocusNonce <= 0) return;
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    quickAddFormRef.current?.scrollIntoView?.({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "center",
    });
    quickAddInputRef.current?.focus?.();
  }, [isAddingTask, quickAddFocusNonce]);

  const taskMap = useMemo(
    () => buildTaskMap(Array.isArray(allTasks) ? allTasks : tasks),
    [allTasks, tasks]
  );
  const goalsById = useMemo(() => buildGoalsMap(goals), [goals]);

  const { activeTasks, completedList } = useMemo(() => {
    const active = [];
    const completed = [];
    for (const t of tasks) {
      if (t.status === "completed") {
        completed.push(t);
      } else if (t.status !== "cancelled") {
        active.push(t);
      }
    }
    return { activeTasks: active, completedList: completed };
  }, [tasks]);

  const completedCount = completedList.length || completedTasks.length;
  const defaultCompletedOpen = activeTasks.length === 0 || completedList.length <= 3;
  const isCompletedOpen = completedToggleOverride ?? defaultCompletedOpen;

  const resetQuickAdd = () => {
    setNewTaskTitle("");
    setNewTaskPriority("medium");
    setNewTaskEstimate(null);
    setIsAddingTask(false);
  };

  const handleQuickAddKeyDown = (e) => {
    if (e.key === "Escape" && !isSubmitting) {
      e.preventDefault();
      resetQuickAdd();
    }
  };

  const handleFormSubmit = async (e) => {
    e.preventDefault();
    if (!newTaskTitle.trim() || isSubmitting) return;

    setIsSubmitting(true);
    try {
      const success = await onQuickAddTask(newTaskTitle.trim(), {
        priority: newTaskPriority,
        estimatedMinutes: newTaskEstimate,
      });
      if (success) {
        resetQuickAdd();
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const renderTaskRow = (task) => {
    const goalObj = resolveGoalObject(task.goal, goalsById);
    return (
      <TodayTaskItem
        key={task._id}
        task={task}
        goalObj={goalObj}
        parentTitle={getParentTitle(task, taskMap)}
        onToggleStatus={onToggleStatus}
        onStartFocus={onStartFocus}
        onUnplanTask={onUnplanTask}
        onOpenInPlanner={onOpenInPlanner}
      />
    );
  };

  return (
    <section className={`space-y-3.5 ${className}`}>
      <div className="flex items-center justify-between gap-2 min-h-8">
        <div className="flex items-center gap-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
            Today's Work
          </h2>
          {tasks.length > 0 && (
            <Badge
              variant="secondary"
              className="text-[11px] font-medium px-2 py-0.5 rounded-md tabular-nums"
            >
              {completedCount}/{tasks.length} done
            </Badge>
          )}
        </div>

        {tasks.length > 0 && (
          <div className="flex items-center gap-2">
            {!isAddingTask && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 text-xs text-muted-foreground hover:text-foreground font-medium rounded-lg px-2.5"
                onClick={() => setIsAddingTask(true)}
              >
                <Plus className="w-3.5 h-3.5 mr-1" /> Add task
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 text-xs text-muted-foreground hover:text-foreground font-medium rounded-lg px-2.5"
              onClick={() => navigate("/planner")}
            >
              Planner <ArrowRight className="w-3 h-3 ml-1" />
            </Button>
          </div>
        )}
      </div>

      {/* Inline Quick Add Task Input */}
      {isAddingTask && (
        <form
          ref={quickAddFormRef}
          onSubmit={handleFormSubmit}
          onKeyDown={handleQuickAddKeyDown}
          className="p-2.5 bg-card border border-primary/40 rounded-xl shadow-xs space-y-2"
        >
          <div className="flex items-center gap-2">
            <Input
              ref={quickAddInputRef}
              autoFocus
              aria-label="New task for today"
              placeholder={PLACEHOLDERS.tasks.quickAdd}
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
              className="border-0 shadow-none focus-visible:ring-0 text-sm h-9 bg-transparent"
              disabled={isSubmitting}
            />
            <Button
              type="submit"
              size="sm"
              disabled={!newTaskTitle.trim() || isSubmitting}
              className="rounded-lg text-xs font-semibold px-3 h-8 shrink-0"
            >
              Add
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isSubmitting}
              onClick={resetQuickAdd}
              className="rounded-lg text-xs font-medium px-2.5 h-8 text-muted-foreground shrink-0"
            >
              Cancel
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 px-1 pt-1.5 border-t border-border/50">
            <div className="flex items-center gap-1" role="group" aria-label="Task priority">
              <span className="text-[11px] font-medium text-muted-foreground mr-1">
                Priority:
              </span>
              {QUICK_ADD_PRIORITIES.map((opt) => {
                const active = newTaskPriority === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={isSubmitting}
                    aria-pressed={active}
                    onClick={() => setNewTaskPriority(opt.id)}
                    className={`h-6 px-2 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                      active
                        ? "bg-primary/10 text-primary border-primary/30 font-semibold"
                        : "bg-background text-muted-foreground border-border/70 hover:text-foreground hover:bg-secondary/60"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1" role="group" aria-label="Estimated duration">
              <span className="text-[11px] font-medium text-muted-foreground mr-1">
                Est:
              </span>
              {QUICK_ADD_ESTIMATES.map((opt) => {
                const active = newTaskEstimate === opt.value;
                return (
                  <button
                    key={String(opt.value)}
                    type="button"
                    disabled={isSubmitting}
                    aria-pressed={active}
                    onClick={() => setNewTaskEstimate(opt.value)}
                    className={`h-6 px-2 rounded-md text-[11px] font-medium border transition-colors cursor-pointer tabular-nums ${
                      active
                        ? "bg-primary/10 text-primary border-primary/30 font-semibold"
                        : "bg-background text-muted-foreground border-border/70 hover:text-foreground hover:bg-secondary/60"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>
        </form>
      )}

      {/* Active-first task list (natural document scroll, no inner scroll trap) */}
      <div className="space-y-3">
        {tasks.length > 0 ? (
          <>
            {activeTasks.length > 0 ? (
              <div className="space-y-2.5">{activeTasks.map(renderTaskRow)}</div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-xl border border-success/25 bg-success/8 text-xs">
                <span className="flex items-center gap-2 font-medium text-success tabular-nums">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  All {tasks.length} planned {tasks.length === 1 ? "task" : "tasks"} finished today
                </span>
                {!isAddingTask && (
                  <button
                    type="button"
                    onClick={() => setIsAddingTask(true)}
                    className="text-primary hover:underline font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    Add another
                  </button>
                )}
              </div>
            )}

            {completedList.length > 0 && (
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  aria-expanded={isCompletedOpen}
                  aria-controls="today-completed-tasks"
                  onClick={() =>
                    setCompletedToggleOverride((prev) => !(prev ?? defaultCompletedOpen))
                  }
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer rounded-md px-1 py-0.5 tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {isCompletedOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>Completed today ({completedList.length})</span>
                </button>

                {isCompletedOpen && (
                  <div id="today-completed-tasks" className="space-y-2">
                    {completedList.map(renderTaskRow)}
                  </div>
                )}
              </div>
            )}
          </>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 rounded-xl border border-dashed border-border/80 bg-card/40 text-xs">
            <span className="text-muted-foreground font-medium">
              {hasRoutines
                ? "No individual tasks added for today yet."
                : "Your today task list will appear here."}
            </span>
            <div className="flex items-center gap-3">
              {!isAddingTask && (
                <button
                  type="button"
                  onClick={() => setIsAddingTask(true)}
                  className="text-primary hover:underline font-medium inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  Add a task
                </button>
              )}
              <button
                type="button"
                onClick={() => navigate("/planner")}
                className="text-muted-foreground hover:text-foreground font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                Open Planner <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

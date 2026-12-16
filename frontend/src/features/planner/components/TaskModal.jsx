import { useState, useEffect, useRef } from "react";
import { Calendar, Clock, Sun, CalendarDays, Ban } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Input } from "@/components/ui/input.jsx";
import { Textarea } from "@/components/ui/textarea.jsx";
import { PLACEHOLDERS } from "@/constants/placeholders.js";
import {
  getTaskProductDate,
  getTodayProductDate,
  getTomorrowProductDate,
  formatScheduleConfirmation,
} from "@/utils/dateUtils.js";

const formatDateToInput = (date) => {
  if (!date) return "";
  if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
    return date.trim();
  }
  const d = new Date(date);
  if (isNaN(d.getTime())) return "";
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

export default function TaskModal({
  open,
  onOpenChange,
  task = null,
  goals = [],
  defaultGoalId = null,
  defaultPlannedToday = false,
  defaultDate = null,
  onSave,
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [goal, setGoal] = useState("");
  const [priority, setPriority] = useState("medium");
  const [estimatedMinutes, setEstimatedMinutes] = useState("");
  const [estimateError, setEstimateError] = useState("");

  // Planning state: 'today' | 'tomorrow' | 'custom' | 'none'
  const [planMode, setPlanMode] = useState("today");
  const [customPlannedDate, setCustomPlannedDate] = useState("");
  const [customDateError, setCustomDateError] = useState("");
  const [titleError, setTitleError] = useState("");

  // Due date state
  const [hasDueDate, setHasDueDate] = useState(false);
  const [dueDate, setDueDate] = useState("");
  const isClosedTask =
    task?.status === "completed" || task?.status === "cancelled";

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [saveError, setSaveError] = useState("");
  const isSubmittingRef = useRef(false);
  const wasOpenRef = useRef(false);
  const initializedTaskIdRef = useRef(null);

  const currentTaskId = task?._id || task?.id || null;

  useEffect(() => {
    const isOpening = Boolean(open) && !wasOpenRef.current;
    const taskChangedWhileOpen = Boolean(open) && initializedTaskIdRef.current !== currentTaskId;
    wasOpenRef.current = Boolean(open);

    if (!open) {
      initializedTaskIdRef.current = null;
      return;
    }

    if (!isOpening && !taskChangedWhileOpen) {
      return;
    }

    initializedTaskIdRef.current = currentTaskId;
    setSaveError("");
    setTitleError("");
    setCustomDateError("");

    if (task) {
      setTitle(task.title || "");
      setDescription(task.description || "");
      setGoal(task.goal || "");
      setPriority(task.priority || "medium");
      setEstimatedMinutes(
        task.estimatedMinutes !== null && task.estimatedMinutes !== undefined
          ? String(task.estimatedMinutes)
          : ""
      );
      setEstimateError("");

      // Determine planMode from canonical product date representation
      const taskDate = getTaskProductDate(task);
      if (taskDate) {
        const todayDate = getTodayProductDate();
        const tomorrowDate = getTomorrowProductDate();

        if (taskDate === todayDate) {
          setPlanMode("today");
          setCustomPlannedDate("");
        } else if (taskDate === tomorrowDate) {
          setPlanMode("tomorrow");
          setCustomPlannedDate("");
        } else {
          setPlanMode("custom");
          setCustomPlannedDate(taskDate);
        }
      } else {
        setPlanMode("none");
        setCustomPlannedDate("");
      }

      // Determine dueDate
      if (task.dueDate) {
        setHasDueDate(true);
        setDueDate(formatDateToInput(task.dueDate));
      } else {
        setHasDueDate(false);
        setDueDate("");
      }
    } else {
      // New task creation default
      setTitle("");
      setDescription("");
      setGoal(defaultGoalId || "");
      setPriority("medium");
      setEstimatedMinutes("");
      setEstimateError("");
      if (defaultDate) {
        const todayDate = getTodayProductDate();
        const tomorrowDate = getTomorrowProductDate();
        if (defaultDate === todayDate) {
          setPlanMode("today");
          setCustomPlannedDate("");
        } else if (defaultDate === tomorrowDate) {
          setPlanMode("tomorrow");
          setCustomPlannedDate("");
        } else {
          setPlanMode("custom");
          setCustomPlannedDate(defaultDate);
        }
      } else if (defaultPlannedToday) {
        setPlanMode("today");
        setCustomPlannedDate("");
      } else {
        setPlanMode("none");
        setCustomPlannedDate("");
      }
      setHasDueDate(false);
      setDueDate("");
    }
  }, [open, currentTaskId, task, defaultGoalId, defaultPlannedToday, defaultDate]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingRef.current || isSubmitting) return;

    if (!title.trim()) {
      setTitleError("Task title is required.");
      return;
    }
    setTitleError("");

    let parsedEstimate = null;
    if (estimatedMinutes.trim() !== "") {
      if (!/^\d+$/.test(estimatedMinutes.trim())) {
        setEstimateError("Enter a whole number between 1 and 1440 minutes.");
        return;
      }
      const num = Number.parseInt(estimatedMinutes.trim(), 10);
      if (num < 1 || num > 1440) {
        setEstimateError("Estimate must be between 1 and 1440 minutes.");
        return;
      }
      parsedEstimate = num;
    }
    setEstimateError("");

    if (!isClosedTask && planMode === "custom") {
      if (!customPlannedDate || !/^\d{4}-\d{2}-\d{2}$/.test(customPlannedDate.trim())) {
        setCustomDateError("Select a valid planned date or switch to No date.");
        return;
      }
    }
    setCustomDateError("");
    setSaveError("");

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      let finalPlannedDate = null;
      if (planMode === "today") {
        finalPlannedDate = getTodayProductDate();
      } else if (planMode === "tomorrow") {
        finalPlannedDate = getTomorrowProductDate();
      } else if (planMode === "custom") {
        finalPlannedDate = customPlannedDate.trim();
      }

      let finalDueDate = undefined;
      if (hasDueDate && dueDate) {
        finalDueDate = new Date(dueDate + "T23:59:59");
      } else if (task && task.dueDate && !hasDueDate) {
        finalDueDate = null;
      }

      const payload = {
        title: title.trim(),
        description: description.trim(),
        goal: goal || null,
        priority,
        estimatedMinutes: parsedEstimate,
        ...(isClosedTask ? {} : { plannedDate: finalPlannedDate }),
        dueDate: finalDueDate,
      };

      const result = await onSave(payload, task?._id);
      if (result === false || result?.ok === false) {
        setSaveError(
          result?.error?.message ||
            result?.error ||
            "Failed to save task. Please try again."
        );
        return;
      }
      onOpenChange(false);
    } catch (err) {
      console.error("Failed to save task:", err);
      setSaveError(err?.message || "Failed to save task. Please try again.");
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] flex flex-col p-0 bg-card border-border rounded-2xl shadow-xl overflow-hidden">
        <DialogHeader className="space-y-1 text-left px-6 pt-6 pb-2 shrink-0">
          <DialogTitle className="text-xl font-semibold text-card-foreground">
            {task ? "Edit Task" : "Create New Task"}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {task
              ? "Update task details, schedule, and assignments."
              : "Add a task to organize your day and goals."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="flex flex-col flex-1 min-h-0">
          <div className="overflow-y-auto px-6 py-2 space-y-4 flex-1">
            {/* Title */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Task Title <span className="text-destructive">*</span>
              </label>
              <Input
                required
                autoFocus
                placeholder={PLACEHOLDERS.tasks.title}
                value={title}
                onChange={(e) => {
                  setTitleError("");
                  setTitle(e.target.value);
                }}
                aria-invalid={Boolean(titleError)}
                className="h-10 rounded-xl font-medium"
              />
              {titleError && (
                <p role="alert" className="text-[11px] text-destructive font-medium">
                  {titleError}
                </p>
              )}
            </div>

          {/* Description */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Description (Optional)
            </label>
            <Textarea
              placeholder={PLACEHOLDERS.tasks.description}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={2}
              className="rounded-xl resize-none"
            />
          </div>

          {/* Goal & Priority */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div className="space-y-1.5">
              <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Goal / Project
              </label>
              <select
                value={goal}
                onChange={(e) => setGoal(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-input bg-card text-foreground text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <option value="">No goal (Standalone)</option>
                {goals.map((g) => (
                  <option key={g._id} value={g._id}>
                    {g.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Priority
              </label>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-input bg-card text-foreground text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
              </select>
            </div>
          </div>

          {/* Estimated Effort (Optional, separate from time-block duration) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Estimated Effort (Optional)
              </label>
              <div className="flex items-center gap-1">
                {[15, 30, 45, 60].map((mins) => {
                  const isActive = estimatedMinutes === String(mins);
                  return (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => {
                        setEstimateError("");
                        setEstimatedMinutes(isActive ? "" : String(mins));
                      }}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                        isActive
                          ? "bg-primary text-primary-foreground border-primary"
                          : "bg-secondary/40 text-muted-foreground border-border/60 hover:text-foreground"
                      }`}
                    >
                      {mins}m
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="relative flex items-center">
              <Input
                type="number"
                min={1}
                max={1440}
                step={1}
                placeholder="No estimate (1–1440 min)"
                value={estimatedMinutes}
                onChange={(e) => {
                  setEstimateError("");
                  setEstimatedMinutes(e.target.value);
                }}
                className="h-9 rounded-xl pr-12 text-sm tabular-nums"
              />
              <span className="text-xs font-medium text-muted-foreground absolute right-3 pointer-events-none">
                min
              </span>
            </div>
            {estimateError && (
              <p className="text-[11px] text-destructive font-medium">{estimateError}</p>
            )}
          </div>

          {/* PART 1: Plan Section (When to work on this task) */}
          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-primary" />
                Plan (When do you intend to work on this?)
              </label>
              {isClosedTask && (
                <span className="text-[11px] text-muted-foreground">
                  Reopen task to change schedule
                </span>
              )}
            </div>

            <div className="grid grid-cols-4 gap-2">
              {[
                { id: "today", label: "Today", icon: Sun },
                { id: "tomorrow", label: "Tomorrow", icon: CalendarDays },
                { id: "custom", label: "Pick date", icon: Calendar },
                { id: "none", label: "No date", icon: Ban },
              ].map((item) => {
                const Icon = item.icon;
                const isSelected = planMode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isClosedTask}
                    onClick={() => {
                      if (isClosedTask) return;
                      setPlanMode(item.id);
                      setCustomDateError("");
                      if (item.id === "custom" && !customPlannedDate) {
                        setCustomPlannedDate(formatDateToInput(new Date()));
                      }
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl text-xs font-medium border transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                      isSelected
                        ? "bg-primary text-primary-foreground border-primary shadow-2xs font-semibold"
                        : "bg-secondary/40 text-muted-foreground border-border hover:text-foreground hover:bg-secondary"
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Custom Date Picker Input */}
            {planMode === "custom" && (
              <div className="pt-1 space-y-1.5">
                <Input
                  type="date"
                  disabled={isClosedTask}
                  value={customPlannedDate}
                  onChange={(e) => {
                    setCustomDateError("");
                    setCustomPlannedDate(e.target.value);
                  }}
                  aria-label="Custom planned date"
                  aria-invalid={Boolean(customDateError)}
                  className="h-9 rounded-xl text-xs"
                />
                {customDateError ? (
                  <p role="alert" className="text-[11px] text-destructive font-medium pl-1">
                    {customDateError}
                  </p>
                ) : customPlannedDate ? (
                  <p className="text-[11px] text-muted-foreground font-medium pl-1">
                    Scheduled for:{" "}
                    <span className="text-foreground font-semibold">
                      {formatScheduleConfirmation(customPlannedDate).replace("Task scheduled for ", "")}
                    </span>
                  </p>
                ) : null}
              </div>
            )}
          </div>

          {/* PART 2: Due Date (Optional completion deadline) */}
          <div className="space-y-2 pt-1 border-t border-border/40">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Due Date (Optional Deadline)
              </label>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setHasDueDate(false)}
                  className={`px-2.5 py-1 text-xs rounded-lg transition-colors ${
                    !hasDueDate
                      ? "bg-secondary text-foreground font-semibold"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  No due date
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setHasDueDate(true);
                    if (!dueDate) setDueDate(formatDateToInput(new Date()));
                  }}
                  className={`px-2.5 py-1 text-xs rounded-lg transition-colors ${
                    hasDueDate
                      ? "bg-secondary text-foreground font-semibold"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Set due date
                </button>
              </div>
            </div>

            {hasDueDate && (
              <Input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="h-9 rounded-xl text-xs"
              />
            )}
          </div>

          {saveError && (
            <p role="alert" className="text-xs font-medium text-destructive px-6 pt-2">
              {saveError}
            </p>
          )}
          </div>

          {/* Dialog Footer Actions */}
          <div className="flex items-center justify-end gap-2.5 px-6 pb-6 pt-3 border-t border-border/40 shrink-0">
            <Button
              type="button"
              variant="ghost"
              disabled={isSubmitting}
              className="rounded-xl"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting}
              className="rounded-xl font-semibold px-6 shadow-xs"
            >
              {isSubmitting ? "Saving..." : task ? "Save Changes" : "Create Task"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

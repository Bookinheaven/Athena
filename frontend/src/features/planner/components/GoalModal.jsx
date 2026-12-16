import { useState, useEffect, useRef } from "react";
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
import { formatGoalDateInput } from "../utils/goalUtils.js";

const PRESET_COLORS = [
  { value: "#6366f1", label: "Indigo" },
  { value: "#3b82f6", label: "Blue" },
  { value: "#06b6d4", label: "Cyan" },
  { value: "#10b981", label: "Emerald" },
  { value: "#f59e0b", label: "Amber" },
  { value: "#ef4444", label: "Red" },
  { value: "#ec4899", label: "Pink" },
  { value: "#8b5cf6", label: "Purple" },
];

export default function GoalModal({
  open,
  onOpenChange,
  goal = null,
  onSave,
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [color, setColor] = useState("#6366f1");
  const [status, setStatus] = useState("active");
  const [startDate, setStartDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [dateError, setDateError] = useState("");
  const [titleError, setTitleError] = useState("");
  const [saveError, setSaveError] = useState("");
  const isSubmittingRef = useRef(false);

  const goalId = goal?._id || goal?.id || null;

  useEffect(() => {
    if (open) {
      setDateError("");
      setTitleError("");
      setSaveError("");
      if (goal) {
        setTitle(goal.title || "");
        setDescription(goal.description || "");
        setColor(goal.color || "#6366f1");
        setStatus(goal.status === "completed" ? "completed" : "active");
        setStartDate(formatGoalDateInput(goal.startDate));
        setDueDate(formatGoalDateInput(goal.dueDate));
      } else {
        setTitle("");
        setDescription("");
        setColor("#6366f1");
        setStatus("active");
        setStartDate("");
        setDueDate("");
      }
    }
  }, [open, goal]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingRef.current || isSubmitting) return;

    if (!title.trim()) {
      setTitleError("Goal title is required.");
      return;
    }
    setTitleError("");

    const trimmedStart = startDate.trim();
    const trimmedDue = dueDate.trim();
    if (trimmedStart && trimmedDue && trimmedDue < trimmedStart) {
      setDateError("Due date cannot be earlier than start date.");
      return;
    }
    setDateError("");
    setSaveError("");

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        color,
        status: goal ? status : "active",
        startDate: trimmedStart || null,
        dueDate: trimmedDue || null,
      };

      const result = await onSave(payload, goalId);
      if (result === false || result?.ok === false) {
        setSaveError(
          result?.error?.message ||
            result?.error ||
            "Failed to save goal. Please try again."
        );
        return;
      }
      onOpenChange(false);
    } catch (err) {
      console.error("Failed to save goal:", err);
      setSaveError(err?.message || "Failed to save goal. Please try again.");
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg max-h-[90vh] flex flex-col p-0 bg-card border-border rounded-2xl shadow-lg overflow-hidden">
        <DialogHeader className="space-y-1 text-left px-6 pt-6 pb-2 shrink-0">
          <DialogTitle className="text-xl font-semibold text-card-foreground">
            {goal ? "Edit Goal" : "Create New Goal"}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {goal
              ? "Update your long-term goal, status, and target timeline."
              : "Define a higher-level goal to organize your tasks."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="flex flex-col flex-1 min-h-0">
          <div className="overflow-y-auto px-6 py-2 space-y-4 flex-1">
            {/* Title */}
            <div className="space-y-1.5">
              <label
                htmlFor="goal-title-input"
                className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Goal Title <span className="text-destructive">*</span>
              </label>
              <Input
                id="goal-title-input"
                required
                autoFocus
                placeholder={PLACEHOLDERS.goals.title}
                value={title}
                onChange={(e) => {
                  setTitleError("");
                  setTitle(e.target.value);
                }}
                aria-invalid={Boolean(titleError)}
                className="h-10 rounded-xl"
              />
              {titleError && (
                <p role="alert" className="text-xs font-medium text-destructive">
                  {titleError}
                </p>
              )}
            </div>

            {/* Description */}
            <div className="space-y-1.5">
              <label
                htmlFor="goal-description-input"
                className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
              >
                Description
              </label>
              <Textarea
                id="goal-description-input"
                placeholder={PLACEHOLDERS.goals.description}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={3}
                className="rounded-xl resize-none"
              />
            </div>

            {/* Goal Status (when editing) */}
            {goal && (
              <div className="space-y-1.5">
                <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground block">
                  Goal Status
                </span>
                <div className="flex items-center gap-2">
                  {[
                    { id: "active", label: "Active" },
                    { id: "completed", label: "Completed" },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setStatus(opt.id)}
                      aria-pressed={status === opt.id}
                      className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                        status === opt.id
                          ? "bg-primary text-primary-foreground border-primary font-semibold"
                          : "bg-secondary/40 text-muted-foreground border-border hover:text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Color Presets */}
            <div className="space-y-1.5">
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground block">
                Color Accent
              </span>
              <div className="flex flex-wrap items-center gap-2.5 pt-1" role="group" aria-label="Goal color presets">
                {PRESET_COLORS.map((preset) => {
                  const isSelected = color === preset.value;
                  return (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => setColor(preset.value)}
                      className={`w-7 h-7 rounded-full flex items-center justify-center transition-transform cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card ${
                        isSelected
                          ? "ring-2 ring-primary ring-offset-2 ring-offset-card scale-110"
                          : "opacity-85 hover:opacity-100"
                      }`}
                      style={{ backgroundColor: preset.value }}
                      aria-label={preset.label}
                      aria-pressed={isSelected}
                      title={preset.label}
                    >
                      {isSelected && (
                        <span
                          className="w-2.5 h-2.5 rounded-full bg-card shadow-xs"
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Start Date & Due Date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="goal-start-date-input"
                  className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Start Date
                </label>
                <Input
                  id="goal-start-date-input"
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    setDateError("");
                    setStartDate(e.target.value);
                  }}
                  aria-invalid={Boolean(dateError)}
                  className="h-10 rounded-xl"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="goal-due-date-input"
                  className="text-xs font-semibold uppercase tracking-wider text-muted-foreground"
                >
                  Target Due Date
                </label>
                <Input
                  id="goal-due-date-input"
                  type="date"
                  value={dueDate}
                  onChange={(e) => {
                    setDateError("");
                    setDueDate(e.target.value);
                  }}
                  aria-invalid={Boolean(dateError)}
                  className="h-10 rounded-xl"
                />
              </div>
            </div>

            {dateError && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {dateError}
              </p>
            )}

            {saveError && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {saveError}
              </p>
            )}
          </div>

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
              className="rounded-xl font-semibold px-5 shadow-xs"
            >
              {isSubmitting ? "Saving..." : goal ? "Save Changes" : "Create Goal"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

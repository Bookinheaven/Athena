import { useState, useEffect, useMemo, useRef } from "react";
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
import {
  Plus,
  Trash2,
  ChevronUp,
  ChevronDown,
  Repeat,
  Clock,
  Target,
  AlertCircle,
} from "lucide-react";
import {
  ISO_WEEKDAYS,
  computeStepsTotalMinutes,
  validateRoutinePayload,
} from "../utils/routineUtils.js";

let nextStepSeed = 1;
function createLocalStepKey() {
  nextStepSeed += 1;
  return `routine-step-${Date.now()}-${nextStepSeed}`;
}

function buildStepRow(step = null) {
  return {
    localKey: step?.localKey || step?.id || step?._id || createLocalStepKey(),
    ...(step?.id || step?._id ? { id: step.id || step._id } : {}),
    title: step?.title || "",
    estimatedMinutes:
      step?.estimatedMinutes !== null && step?.estimatedMinutes !== undefined
        ? step.estimatedMinutes
        : "",
  };
}

export default function RoutineModal({
  open,
  onOpenChange,
  routine = null,
  goals = [],
  onSave,
}) {
  const [title, setTitle] = useState(routine?.title || "");
  const [description, setDescription] = useState(routine?.description || "");
  const [goalId, setGoalId] = useState(routine?.goalId || routine?.goal || "");
  const [recurrenceType, setRecurrenceType] = useState(
    routine?.recurrenceType || "daily"
  );
  const [recurrenceDays, setRecurrenceDays] = useState(
    Array.isArray(routine?.recurrenceDays) && routine.recurrenceDays.length > 0
      ? routine.recurrenceDays
      : [1, 2, 3, 4, 5, 6, 7]
  );
  const [estimatedMinutes, setEstimatedMinutes] = useState(
    routine?.estimatedMinutes ?? 15
  );
  const [targetTime, setTargetTime] = useState(routine?.targetTime || "");
  const [steps, setSteps] = useState(() =>
    Array.isArray(routine?.steps) && routine.steps.length > 0
      ? [...routine.steps]
          .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
          .map((s) => buildStepRow(s))
      : [buildStepRow()]
  );

  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const stepInputRefs = useRef(new Map());

  useEffect(() => {
    if (open) {
      setErrors({});
      if (routine) {
        setTitle(routine.title || "");
        setDescription(routine.description || "");
        setGoalId(routine.goalId || routine.goal || "");
        setRecurrenceType(routine.recurrenceType || "daily");
        setRecurrenceDays(
          Array.isArray(routine.recurrenceDays) && routine.recurrenceDays.length > 0
            ? routine.recurrenceDays
            : [1, 2, 3, 4, 5, 6, 7]
        );
        setEstimatedMinutes(routine.estimatedMinutes ?? 15);
        setTargetTime(routine.targetTime || "");

        if (Array.isArray(routine.steps) && routine.steps.length > 0) {
          const sorted = [...routine.steps].sort(
            (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)
          );
          setSteps(sorted.map((s) => buildStepRow(s)));
        } else {
          setSteps([buildStepRow()]);
        }
      } else {
        setTitle("");
        setDescription("");
        setGoalId("");
        setRecurrenceType("daily");
        setRecurrenceDays([1, 2, 3, 4, 5, 6, 7]);
        setEstimatedMinutes(15);
        setTargetTime("");
        setSteps([buildStepRow()]);
      }
    }
  }, [open, routine]);

  const stepsTotalMinutes = useMemo(
    () => computeStepsTotalMinutes(steps),
    [steps]
  );

  // Recurrence days toggling
  const toggleDay = (dayNum) => {
    setRecurrenceDays((prev) => {
      const exists = prev.includes(dayNum);
      if (exists) {
        return prev.filter((d) => d !== dayNum);
      }
      return [...prev, dayNum].sort((a, b) => a - b);
    });
    if (errors.recurrenceDays) {
      setErrors((prev) => ({ ...prev, recurrenceDays: null }));
    }
  };

  const selectQuickDays = (type) => {
    if (type === "all") setRecurrenceDays([1, 2, 3, 4, 5, 6, 7]);
    if (type === "weekdays") setRecurrenceDays([1, 2, 3, 4, 5]);
    if (type === "weekends") setRecurrenceDays([6, 7]);
    if (errors.recurrenceDays) {
      setErrors((prev) => ({ ...prev, recurrenceDays: null }));
    }
  };

  // Step operations using stable localKey
  const handleAddStep = () => {
    setSteps((prev) => [...prev, buildStepRow()]);
    if (errors.steps || errors.stepTitles) {
      setErrors((prev) => ({ ...prev, steps: null, stepTitles: null }));
    }
  };

  const handleUpdateStep = (localKey, field, value) => {
    setSteps((prev) =>
      prev.map((step) =>
        step.localKey === localKey ? { ...step, [field]: value } : step
      )
    );
    if ((field === "title" || field === "estimatedMinutes") && errors.stepTitles) {
      setErrors((prev) => ({ ...prev, stepTitles: null }));
    }
  };

  const handleRemoveStep = (localKey) => {
    if (steps.length <= 1) return;
    setSteps((prev) => prev.filter((s) => s.localKey !== localKey));
  };

  const handleMoveStep = (index, direction, focusLocalKey = null) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= steps.length) return;
    setSteps((prev) => {
      const copy = [...prev];
      const temp = copy[index];
      copy[index] = copy[targetIndex];
      copy[targetIndex] = temp;
      return copy;
    });
    if (focusLocalKey && typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => {
        stepInputRefs.current.get(focusLocalKey)?.focus?.();
      });
    }
  };

  const handleStepKeyDown = (event, index, localKey) => {
    if (event.altKey && event.key === "ArrowUp") {
      event.preventDefault();
      handleMoveStep(index, -1, localKey);
    } else if (event.altKey && event.key === "ArrowDown") {
      event.preventDefault();
      handleMoveStep(index, 1, localKey);
    }
  };

  const handleMatchStepsDuration = () => {
    if (stepsTotalMinutes < 1) return;
    const clamped = Math.min(480, Math.max(1, stepsTotalMinutes));
    setEstimatedMinutes(clamped);
    if (errors.estimatedMinutes) {
      setErrors((prev) => ({ ...prev, estimatedMinutes: null }));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingRef.current || isSubmitting) return;

    const preparedSteps = steps.map((s, idx) => {
      const hasEst =
        s.estimatedMinutes !== "" &&
        s.estimatedMinutes !== null &&
        s.estimatedMinutes !== undefined;
      return {
        ...(s.id ? { id: s.id } : {}),
        title: s.title.trim(),
        sortOrder: idx,
        estimatedMinutes: hasEst ? Number(s.estimatedMinutes) : null,
      };
    });

    const parsedEst =
      estimatedMinutes === "" ||
      estimatedMinutes === null ||
      estimatedMinutes === undefined
        ? ""
        : Number(estimatedMinutes);

    const formData = {
      title: title.trim(),
      description: description.trim(),
      goalId: goalId || null,
      recurrenceType,
      recurrenceDays:
        recurrenceType === "daily" ? [1, 2, 3, 4, 5, 6, 7] : recurrenceDays,
      estimatedMinutes: parsedEst,
      targetTime: targetTime ? targetTime.slice(0, 5) : null,
      steps: preparedSteps,
    };

    const validation = validateRoutinePayload(formData);
    if (!validation.isValid) {
      setErrors(validation.errors);
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setErrors({});
    try {
      await onSave(formData, routine?.id || routine?._id);
      onOpenChange(false);
    } catch (err) {
      console.error("Failed to save routine:", err);
      setErrors({ form: err?.message || "Failed to save routine" });
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl max-h-[90vh] flex flex-col p-0 bg-card border-border rounded-2xl shadow-xl overflow-hidden">
        <DialogHeader className="space-y-1 text-left px-6 pt-6 pb-2 shrink-0">
          <DialogTitle className="text-xl font-semibold text-card-foreground flex items-center gap-2">
            <Repeat className="w-5 h-5 text-primary" />
            {routine ? "Edit Routine" : "Create New Routine"}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {routine
              ? "Update routine parameters and checklist steps. Future unstarted occurrences will update automatically."
              : "Define a recurring daily or scheduled routine with multi-step checklist items."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} noValidate className="flex flex-col flex-1 min-h-0">
          <div className="overflow-y-auto px-6 py-2 space-y-5 flex-1">
            {errors.form && (
              <div
                role="alert"
                className="flex items-center gap-2 p-3 text-xs bg-destructive/10 text-destructive border border-destructive/20 rounded-xl"
              >
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{errors.form}</span>
              </div>
            )}

            {/* Title */}
            <div className="space-y-1.5">
              <label
                htmlFor="routine-title-input"
                className="text-xs font-semibold text-foreground uppercase tracking-wider"
              >
                Routine Title <span className="text-destructive">*</span>
              </label>
              <Input
                id="routine-title-input"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (errors.title) setErrors((p) => ({ ...p, title: null }));
                }}
                placeholder="e.g. Morning Focus Ritual"
                aria-invalid={Boolean(errors.title)}
                className="rounded-xl border-border bg-background focus-visible:ring-primary/20 text-sm h-10"
                maxLength={150}
                autoFocus
              />
              {errors.title && (
                <p role="alert" className="text-xs text-destructive font-medium">
                  {errors.title}
                </p>
              )}
            </div>

            {/* Description */}
            <div className="space-y-1.5">
              <label
                htmlFor="routine-description-input"
                className="text-xs font-semibold text-muted-foreground uppercase tracking-wider"
              >
                Description (Optional)
              </label>
              <Textarea
                id="routine-description-input"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Add details, intentions, or notes for this routine..."
                className="rounded-xl border-border bg-background focus-visible:ring-primary/20 text-sm min-h-[70px] resize-none"
                rows={2}
              />
            </div>

            {/* Goal & Duration Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Goal Association */}
              <div className="space-y-1.5">
                <label
                  htmlFor="routine-goal-select"
                  className="text-xs font-semibold text-muted-foreground uppercase tracking-wider flex items-center gap-1.5"
                >
                  <Target className="w-3.5 h-3.5" /> Associated Goal
                </label>
                <select
                  id="routine-goal-select"
                  value={goalId}
                  onChange={(e) => setGoalId(e.target.value)}
                  className="w-full h-10 rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/20 cursor-pointer"
                >
                  <option value="">No goal linked</option>
                  {goals.map((g) => (
                    <option key={g._id || g.id} value={g._id || g.id}>
                      {g.title}
                    </option>
                  ))}
                </select>
              </div>

              {/* Estimated Duration + Match Steps */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="routine-duration-input"
                    className="text-xs font-semibold text-foreground uppercase tracking-wider flex items-center gap-1.5"
                  >
                    <Clock className="w-3.5 h-3.5" /> Estimated Total (min)
                  </label>
                  {stepsTotalMinutes > 0 && (
                    <button
                      type="button"
                      onClick={handleMatchStepsDuration}
                      disabled={Number(estimatedMinutes) === Math.min(480, stepsTotalMinutes)}
                      className="text-[11px] font-semibold text-primary hover:underline disabled:opacity-50 disabled:no-underline cursor-pointer"
                    >
                      Match Steps (~{stepsTotalMinutes}m)
                    </button>
                  )}
                </div>
                <Input
                  id="routine-duration-input"
                  type="number"
                  min={1}
                  max={480}
                  value={estimatedMinutes}
                  onChange={(e) => {
                    setEstimatedMinutes(e.target.value);
                    if (errors.estimatedMinutes)
                      setErrors((p) => ({ ...p, estimatedMinutes: null }));
                  }}
                  aria-invalid={Boolean(errors.estimatedMinutes)}
                  className="rounded-xl border-border bg-background text-sm h-10 tabular-nums"
                />
                {errors.estimatedMinutes && (
                  <p role="alert" className="text-xs text-destructive font-medium">
                    {errors.estimatedMinutes}
                  </p>
                )}
              </div>
            </div>

            {/* Recurrence Selection */}
            <div className="space-y-3 p-4 rounded-xl border border-border/70 bg-secondary/20">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-foreground uppercase tracking-wider flex items-center gap-1.5">
                  <Repeat className="w-3.5 h-3.5 text-primary" /> Recurrence Pattern
                </label>
                <div className="flex items-center gap-2">
                  <label className="text-xs font-medium text-muted-foreground flex items-center gap-1 cursor-pointer">
                    <Clock className="w-3 h-3" /> Preferred Time:
                    <input
                      type="time"
                      value={targetTime}
                      onChange={(e) => setTargetTime(e.target.value)}
                      className="ml-1 px-2 py-0.5 text-xs rounded-lg border border-border bg-background text-foreground"
                    />
                  </label>
                </div>
              </div>

              {/* Type selector toggle */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRecurrenceType("daily")}
                  className={`py-2 px-3 text-xs font-medium rounded-xl border transition-colors text-center cursor-pointer ${
                    recurrenceType === "daily"
                      ? "bg-primary text-primary-foreground border-primary shadow-xs font-semibold"
                      : "bg-background text-muted-foreground border-border hover:bg-secondary/40"
                  }`}
                >
                  Every Day (Daily)
                </button>
                <button
                  type="button"
                  onClick={() => setRecurrenceType("selected_days")}
                  className={`py-2 px-3 text-xs font-medium rounded-xl border transition-colors text-center cursor-pointer ${
                    recurrenceType === "selected_days"
                      ? "bg-primary text-primary-foreground border-primary shadow-xs font-semibold"
                      : "bg-background text-muted-foreground border-border hover:bg-secondary/40"
                  }`}
                >
                  Selected Weekdays
                </button>
              </div>

              {/* Weekdays picker */}
              {recurrenceType === "selected_days" && (
                <div className="space-y-2 pt-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      Select active days:
                    </span>
                    <div className="flex items-center gap-1.5 text-[10px]">
                      <button
                        type="button"
                        onClick={() => selectQuickDays("weekdays")}
                        className="px-2 py-0.5 rounded-md bg-secondary text-secondary-foreground hover:bg-secondary/80 transition-colors cursor-pointer"
                      >
                        Weekdays
                      </button>
                      <button
                        type="button"
                        onClick={() => selectQuickDays("weekends")}
                        className="px-2 py-0.5 rounded-md bg-secondary text-secondary-foreground hover:bg-secondary/80 transition-colors cursor-pointer"
                      >
                        Weekends
                      </button>
                      <button
                        type="button"
                        onClick={() => selectQuickDays("all")}
                        className="px-2 py-0.5 rounded-md bg-secondary text-secondary-foreground hover:bg-secondary/80 transition-colors cursor-pointer"
                      >
                        All
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-7 gap-1.5">
                    {ISO_WEEKDAYS.map((w) => {
                      const isSelected = recurrenceDays.includes(w.day);
                      return (
                        <button
                          key={w.day}
                          type="button"
                          onClick={() => toggleDay(w.day)}
                          aria-pressed={isSelected}
                          className={`h-9 rounded-xl flex flex-col items-center justify-center text-xs font-medium transition-colors cursor-pointer ${
                            isSelected
                              ? "bg-primary text-primary-foreground font-semibold shadow-2xs"
                              : "bg-background border border-border text-muted-foreground hover:border-foreground/40"
                          }`}
                          title={w.label}
                        >
                          <span>{w.short}</span>
                        </button>
                      );
                    })}
                  </div>

                  {errors.recurrenceDays && (
                    <p role="alert" className="text-xs text-destructive font-medium">
                      {errors.recurrenceDays}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Checklist Steps Section */}
            <div className="space-y-3 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <label className="text-xs font-semibold text-foreground uppercase tracking-wider">
                      Checklist Steps <span className="text-destructive">*</span>
                    </label>
                    {stepsTotalMinutes > 0 && (
                      <span
                        data-testid="routine-steps-total"
                        className="text-[11px] font-mono text-muted-foreground tabular-nums"
                      >
                        Steps total: ~{stepsTotalMinutes}m
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    Order your steps from first to last (Alt + ↑/↓ reorders). Single-step routines need only 1 step.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleAddStep}
                  className="h-8 rounded-xl text-xs gap-1 font-medium shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Step
                </Button>
              </div>

              {errors.stepTitles && (
                <p role="alert" className="text-xs text-destructive font-medium">
                  {errors.stepTitles}
                </p>
              )}
              {errors.steps && (
                <p role="alert" className="text-xs text-destructive font-medium">
                  {errors.steps}
                </p>
              )}

              <div className="space-y-2">
                {steps.map((step, idx) => (
                  <div
                    key={step.localKey}
                    className="flex items-center gap-2 p-2.5 rounded-xl border border-border/80 bg-background hover:border-border transition-colors"
                  >
                    <span className="w-5 h-5 rounded-full bg-secondary text-secondary-foreground text-[10px] font-bold flex items-center justify-center font-mono shrink-0 tabular-nums">
                      {idx + 1}
                    </span>

                    {/* Step Title Input */}
                    <Input
                      ref={(el) => {
                        if (el) {
                          stepInputRefs.current.set(step.localKey, el);
                        } else {
                          stepInputRefs.current.delete(step.localKey);
                        }
                      }}
                      value={step.title}
                      onChange={(e) =>
                        handleUpdateStep(step.localKey, "title", e.target.value)
                      }
                      onKeyDown={(e) => handleStepKeyDown(e, idx, step.localKey)}
                      placeholder={`Step ${idx + 1} action (e.g. Drink glass of water)`}
                      aria-label={`Step ${idx + 1} title`}
                      className="flex-1 rounded-lg border-border bg-card text-xs h-9 focus-visible:ring-primary/20"
                      maxLength={150}
                    />

                    {/* Step Duration (optional) */}
                    <div className="w-20 shrink-0">
                      <Input
                        type="number"
                        min={1}
                        max={180}
                        value={step.estimatedMinutes}
                        onChange={(e) =>
                          handleUpdateStep(
                            step.localKey,
                            "estimatedMinutes",
                            e.target.value
                          )
                        }
                        onKeyDown={(e) => handleStepKeyDown(e, idx, step.localKey)}
                        placeholder="min"
                        aria-label={`Step ${idx + 1} estimated minutes`}
                        className="rounded-lg border-border bg-card text-xs h-9 text-center tabular-nums"
                        title="Estimated minutes for this step"
                      />
                    </div>

                    {/* Accessible Touch & Keyboard Reorder Buttons */}
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveStep(idx, -1, step.localKey)}
                        className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary/60 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title="Move step up"
                        aria-label={`Move step ${idx + 1} up`}
                      >
                        <ChevronUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === steps.length - 1}
                        onClick={() => handleMoveStep(idx, 1, step.localKey)}
                        className="h-8 w-8 inline-flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary/60 disabled:opacity-30 disabled:cursor-not-allowed transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        title="Move step down"
                        aria-label={`Move step ${idx + 1} down`}
                      >
                        <ChevronDown className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Delete button */}
                    <button
                      type="button"
                      disabled={steps.length <= 1}
                      onClick={() => handleRemoveStep(step.localKey)}
                      className="h-8 w-8 inline-flex items-center justify-center text-muted-foreground hover:text-destructive disabled:opacity-20 disabled:hover:text-muted-foreground transition-colors rounded-lg shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      title={
                        steps.length <= 1
                          ? "At least one step is required"
                          : "Remove step"
                      }
                      aria-label={`Remove step ${idx + 1}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Form Actions */}
          <div className="flex items-center justify-end gap-2.5 px-6 pb-6 pt-3 border-t border-border shrink-0">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
              className="rounded-xl text-xs font-medium h-9 px-4"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isSubmitting}
              className="rounded-xl font-semibold text-xs h-9 px-5 shadow-xs"
            >
              {isSubmitting
                ? "Saving..."
                : routine
                ? "Save Changes"
                : "Create Routine"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

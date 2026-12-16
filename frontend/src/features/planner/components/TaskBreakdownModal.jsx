import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, GitBranch, Plus, RefreshCw, Trash2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Input } from "@/components/ui/input.jsx";
import { Badge } from "@/components/ui/badge.jsx";
import taskService from "../../../../services/taskService.js";
import {
  BreakdownSubmissionTracker,
  MAX_BREAKDOWN_SUBTASKS,
  buildCanonicalBreakdownPayload,
  getTaskId,
} from "../utils/taskHierarchy.js";

function createEmptyRow(defaultPriority = "medium") {
  return {
    localId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: "",
    estimatedMinutes: "",
    priority: defaultPriority || "medium",
    plannedDate: "",
  };
}

export default function TaskBreakdownModal({
  open,
  onOpenChange,
  task = null,
  frictionContext = null,
  onSubmitBreakdown = null,
  onSuccess,
}) {
  const parentId = getTaskId(task);
  const defaultPriority = task?.priority || "medium";

  const [rows, setRows] = useState(() => [
    createEmptyRow(defaultPriority),
    createEmptyRow(defaultPriority),
  ]);
  const [dismissFriction, setDismissFriction] = useState(Boolean(frictionContext));
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorState, setErrorState] = useState(null);

  const trackerRef = useRef(null);
  if (!trackerRef.current) {
    trackerRef.current = new BreakdownSubmissionTracker();
  }

  useEffect(() => {
    if (open) {
      setRows([createEmptyRow(defaultPriority), createEmptyRow(defaultPriority)]);
      setDismissFriction(Boolean(frictionContext));
      setErrorState(null);
      setIsSubmitting(false);
      trackerRef.current.reset();
    }
  }, [open, parentId, defaultPriority, frictionContext]);

  const estimateStats = useMemo(() => {
    const activeRows = rows.filter(
      (r) =>
        (r.title && r.title.trim()) ||
        (r.estimatedMinutes !== "" && r.estimatedMinutes != null) ||
        Boolean(r.plannedDate)
    );
    const estimatedRows = activeRows.filter(
      (r) =>
        r.estimatedMinutes !== "" &&
        r.estimatedMinutes != null &&
        Number.isFinite(Number(r.estimatedMinutes)) &&
        Number(r.estimatedMinutes) > 0
    );
    const childTotalMinutes = estimatedRows.reduce(
      (sum, r) => sum + Number(r.estimatedMinutes),
      0
    );
    const parentEst =
      typeof task?.estimatedMinutes === "number" ? task.estimatedMinutes : null;
    const isComplete =
      activeRows.length > 0 && estimatedRows.length === activeRows.length;

    return {
      activeCount: activeRows.length,
      estimatedCount: estimatedRows.length,
      childTotalMinutes,
      parentEstimateMinutes: parentEst,
      isComplete,
      deltaMinutes: parentEst !== null ? childTotalMinutes - parentEst : null,
    };
  }, [rows, task?.estimatedMinutes]);

  const handleRowChange = (index, field, value) => {
    setErrorState(null);
    setRows((prev) =>
      prev.map((row, idx) => (idx === index ? { ...row, [field]: value } : row))
    );
  };

  const handleAddRow = () => {
    if (rows.length >= MAX_BREAKDOWN_SUBTASKS) return;
    setErrorState(null);
    setRows((prev) => [...prev, createEmptyRow(defaultPriority)]);
  };

  const handleRemoveRow = (index) => {
    if (rows.length <= 1) return;
    setErrorState(null);
    setRows((prev) => prev.filter((_, idx) => idx !== index));
  };

  const executeSubmission = async ({ rotateExpiredKey = false } = {}) => {
    if (!parentId || isSubmitting || trackerRef.current.inFlight) return;

    const canonical = buildCanonicalBreakdownPayload(rows, dismissFriction);
    if (!canonical.valid) {
      setErrorState({
        type: "validation",
        message: canonical.error,
      });
      return;
    }

    const idempotencyKey = rotateExpiredKey
      ? trackerRef.current.rotateKey(canonical.signature)
      : trackerRef.current.getOrCreateKey(canonical.signature);

    trackerRef.current.inFlight = true;
    setIsSubmitting(true);
    setErrorState(null);

    try {
      const submitFn =
        onSubmitBreakdown ||
        ((id, payload, key) => taskService.breakdownTask(id, payload, key));

      const result = await submitFn(parentId, canonical.payload, idempotencyKey);
      trackerRef.current.reset();
      onSuccess?.(result);
      onOpenChange?.(false);
    } catch (err) {
      const status = err?.status;
      const code = err?.code || err?.data?.code;

      if (status === 409 && code === "IDEMPOTENCY_KEY_EXPIRED") {
        setErrorState({
          type: "expired_key",
          message:
            err?.message ||
            "This breakdown submission key expired before completion. Start a fresh retry to submit.",
          canRotateAndRetry: true,
        });
      } else if (status === 409) {
        setErrorState({
          type: "conflict",
          message:
            err?.message ||
            "This submission conflicts with a previous breakdown key or task state.",
          canRotateAndRetry: true,
        });
      } else {
        setErrorState({
          type: "retryable",
          message:
            err?.message ||
            "Could not create subtasks. Retry to safely reuse your submission key.",
          canRotateAndRetry: false,
        });
      }
    } finally {
      trackerRef.current.inFlight = false;
      setIsSubmitting(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    await executeSubmission({ rotateExpiredKey: false });
  };

  const handleRowInputKeyDown = (e) => {
    if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
    }
  };

  if (!task) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px] max-h-[90vh] overflow-y-auto rounded-2xl border-border bg-card">
        <DialogHeader>
          <DialogTitle className="text-lg font-bold tracking-tight flex items-center gap-2">
            <GitBranch className="w-4 h-4 text-primary" />
            Break Into Smaller Tasks
          </DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Split &ldquo;{task.title}&rdquo; into concrete, independently schedulable subtasks.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4 pt-1">
          {/* Parent context summary */}
          <div className="p-3 rounded-xl border border-border/70 bg-background/60 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-foreground truncate max-w-[380px]">
                Parent: {task.title}
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {task.estimatedMinutes != null && (
                  <Badge variant="secondary" className="text-[11px] font-medium">
                    Parent est: {task.estimatedMinutes}m
                  </Badge>
                )}
                {task.hasChildren && task.subtaskSummary && (
                  <Badge variant="outline" className="text-[11px] font-medium">
                    Existing: {task.subtaskSummary.activeCount} active subtask
                    {task.subtaskSummary.activeCount === 1 ? "" : "s"}
                  </Badge>
                )}
              </div>
            </div>

            {frictionContext && (
              <div className="flex items-start gap-2 pt-1 text-[11px] text-warning">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>
                  Friction detected
                  {typeof frictionContext.rescheduleCount === "number"
                    ? ` · rescheduled ${frictionContext.rescheduleCount}x`
                    : ""}
                  {typeof frictionContext.focusMinutes === "number" &&
                  frictionContext.focusMinutes > 0
                    ? ` · ${frictionContext.focusMinutes}m logged so far`
                    : ""}
                </span>
              </div>
            )}
          </div>

          {/* Subtask rows */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">
                Subtasks ({rows.length}/{MAX_BREAKDOWN_SUBTASKS})
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleAddRow}
                disabled={rows.length >= MAX_BREAKDOWN_SUBTASKS || isSubmitting}
                className="h-7 px-2.5 text-xs rounded-lg gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add Row
              </Button>
            </div>

            <div className="space-y-2">
              {rows.map((row, index) => (
                <div
                  key={row.localId}
                  className="grid grid-cols-12 gap-2 items-center p-2 rounded-xl border border-border/60 bg-background/40"
                >
                  <div className="col-span-12 sm:col-span-5">
                    <Input
                      value={row.title}
                      onChange={(e) => handleRowChange(index, "title", e.target.value)}
                      onKeyDown={handleRowInputKeyDown}
                      placeholder={`Subtask ${index + 1} title *`}
                      maxLength={200}
                      disabled={isSubmitting}
                      className="h-8 text-xs rounded-lg bg-background"
                      aria-label={`Subtask ${index + 1} title`}
                    />
                  </div>
                  <div className="col-span-4 sm:col-span-2">
                    <Input
                      type="number"
                      min={1}
                      max={1440}
                      value={row.estimatedMinutes}
                      onChange={(e) =>
                        handleRowChange(index, "estimatedMinutes", e.target.value)
                      }
                      onKeyDown={handleRowInputKeyDown}
                      placeholder="Est (m)"
                      disabled={isSubmitting}
                      className="h-8 text-xs rounded-lg bg-background"
                      aria-label={`Subtask ${index + 1} estimated minutes`}
                    />
                  </div>
                  <div className="col-span-4 sm:col-span-2">
                    <select
                      value={row.priority}
                      onChange={(e) => handleRowChange(index, "priority", e.target.value)}
                      disabled={isSubmitting}
                      aria-label={`Subtask ${index + 1} priority`}
                      className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs text-foreground"
                    >
                      <option value="low">Low</option>
                      <option value="medium">Medium</option>
                      <option value="high">High</option>
                    </select>
                  </div>
                  <div className="col-span-3 sm:col-span-2">
                    <Input
                      type="date"
                      value={row.plannedDate}
                      onChange={(e) =>
                        handleRowChange(index, "plannedDate", e.target.value)
                      }
                      onKeyDown={handleRowInputKeyDown}
                      disabled={isSubmitting}
                      className="h-8 text-[11px] rounded-lg bg-background px-1.5"
                      aria-label={`Subtask ${index + 1} planned date`}
                    />
                  </div>
                  <div className="col-span-1 flex justify-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      onClick={() => handleRemoveRow(index)}
                      disabled={rows.length <= 1 || isSubmitting}
                      className="h-7 w-7 text-muted-foreground hover:text-destructive"
                      aria-label={`Remove subtask ${index + 1}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Non-blocking estimate comparison & coverage preview */}
          <div className="p-3 rounded-xl border border-border/60 bg-secondary/20 text-xs space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-muted-foreground">
                Known subtask estimate total:{" "}
                <strong className="text-foreground">
                  {estimateStats.estimatedCount > 0
                    ? `${estimateStats.childTotalMinutes}m`
                    : "None"}
                </strong>
              </span>
              <span
                className={
                  estimateStats.isComplete
                    ? "text-success font-medium"
                    : "text-warning font-medium"
                }
              >
                {estimateStats.isComplete
                  ? `Complete (${estimateStats.estimatedCount}/${estimateStats.activeCount} estimated)`
                  : `Incomplete coverage (${estimateStats.estimatedCount}/${estimateStats.activeCount} estimated)`}
              </span>
            </div>
            {estimateStats.parentEstimateMinutes !== null &&
              estimateStats.estimatedCount > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  {estimateStats.deltaMinutes === 0
                    ? `Matches parent estimate (${estimateStats.parentEstimateMinutes}m).`
                    : estimateStats.deltaMinutes > 0
                      ? `${estimateStats.deltaMinutes}m above parent estimate (${estimateStats.parentEstimateMinutes}m) — informational only.`
                      : `${Math.abs(estimateStats.deltaMinutes)}m below parent estimate (${estimateStats.parentEstimateMinutes}m) — informational only.`}
                </p>
              )}
          </div>

          {frictionContext && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
              <input
                type="checkbox"
                checked={dismissFriction}
                onChange={(e) => {
                  setErrorState(null);
                  setDismissFriction(e.target.checked);
                }}
                disabled={isSubmitting}
                className="rounded border-border"
              />
              Dismiss task friction advisory once subtasks are created
            </label>
          )}

          {errorState && (
            <div
              role="alert"
              className="p-3 rounded-xl border border-destructive/40 bg-destructive/10 text-xs text-destructive space-y-2"
            >
              <p>{errorState.message}</p>
              {errorState.canRotateAndRetry && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={isSubmitting}
                  onClick={() => executeSubmission({ rotateExpiredKey: true })}
                  className="h-7 text-xs gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10"
                >
                  <RefreshCw className="w-3 h-3" />
                  {errorState.type === "expired_key"
                    ? "Retry with Fresh Key"
                    : "Use New Submission Key & Retry"}
                </Button>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/50">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => onOpenChange?.(false)}
              disabled={isSubmitting}
              className="rounded-xl text-xs"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isSubmitting}
              className="rounded-xl text-xs font-semibold gap-1.5"
            >
              {isSubmitting ? "Creating Subtasks..." : "Create Subtasks"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

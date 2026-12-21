import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Clock,
  FastForward,
  ChevronDown,
  ChevronUp,
  Loader2,
  ListChecks,
  Check,
  RotateCcw,
  MoreVertical,
  ExternalLink,
  Play,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.jsx";
import { formatTargetTime } from "../../planner/utils/routineUtils.js";

export default React.memo(function TodayRoutineItem({
  occurrence,
  onCompleteStep,
  onSkipOccurrence,
  onUnskipOccurrence,
  onStartFocusStep,
  initiallyExpanded = false,
}) {
  const navigate = useNavigate();

  const PROGRESSIVE_STEP_LIMIT = 6;

  const [isExpanded, setIsExpanded] = useState(initiallyExpanded);
  const [showAllSteps, setShowAllSteps] = useState(false);
  const [mutatingStepId, setMutatingStepId] = useState(null);
  const [isSkipping, setIsSkipping] = useState(false);
  const [isUnskipping, setIsUnskipping] = useState(false);

  const isCompleted = occurrence.status === "completed";
  const isSkipped = occurrence.status === "skipped";
  const isInProgress = occurrence.status === "in_progress";
  const isPending = occurrence.status === "pending";

  const occurrenceId = occurrence.id || occurrence._id;
  const routineTitle =
    occurrence.snapshotTitle || occurrence.titleSnapshot || occurrence.title || "Routine";
  const checklistId = `routine-steps-${occurrenceId}`;
  const timeDisplay = formatTargetTime(occurrence.targetTime);
  const steps = Array.isArray(occurrence.steps) ? occurrence.steps : [];
  const hasOverflowSteps = steps.length > PROGRESSIVE_STEP_LIMIT;
  const visibleSteps =
    hasOverflowSteps && !showAllSteps
      ? steps.slice(0, PROGRESSIVE_STEP_LIMIT)
      : steps;
  const hiddenStepsCount = steps.length - PROGRESSIVE_STEP_LIMIT;
  const isSingleStep = occurrence.totalSteps === 1 && steps.length === 1;
  const singleStep = isSingleStep ? steps[0] : null;

  const handleStepClick = async (step) => {
    if (mutatingStepId || isSkipping || isUnskipping) return;
    const nextCompleted = step.status !== "completed";
    setMutatingStepId(step.id || step._id);
    try {
      await onCompleteStep(occurrence.id || occurrence._id, step.id || step._id, nextCompleted);
    } finally {
      setMutatingStepId(null);
    }
  };

  const handleSkipClick = async (e) => {
    if (e) e.stopPropagation();
    if (isSkipped || isCompleted || isSkipping || isUnskipping || mutatingStepId) return;
    setIsSkipping(true);
    try {
      await onSkipOccurrence(occurrence.id || occurrence._id);
    } finally {
      setIsSkipping(false);
    }
  };

  const handleUnskipClick = async (e) => {
    if (e) e.stopPropagation();
    if (!isSkipped || isUnskipping || isSkipping || mutatingStepId) return;
    if (!onUnskipOccurrence) return;
    setIsUnskipping(true);
    try {
      await onUnskipOccurrence(occurrence.id || occurrence._id);
    } finally {
      setIsUnskipping(false);
    }
  };

  const handleManageClick = (e) => {
    if (e) e.stopPropagation();
    navigate("/planner?tab=routines");
  };

  // Case 1: Single-step compact recurring task item
  if (isSingleStep && singleStep) {
    const isStepDone = singleStep.status === "completed";

    return (
      <div
        className={`group flex items-center justify-between gap-2 p-3.5 rounded-xl border transition-colors ${isCompleted
          ? "bg-success/8 border-success/25"
          : isSkipped
            ? "bg-muted/35 border-border/60"
            : "bg-card border-border hover:border-border/80 shadow-2xs"
          }`}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {/* Checkbox button */}
          <button
            type="button"
            disabled={mutatingStepId === (singleStep.id || singleStep._id) || isSkipping || isUnskipping}
            onClick={() => handleStepClick(singleStep)}
            aria-pressed={isStepDone}
            aria-label={
              isStepDone
                ? `Mark ${routineTitle} as incomplete`
                : isSkipped
                  ? `Complete and unskip ${routineTitle}`
                  : `Mark ${routineTitle} as completed`
            }
            className={`w-5 h-5 rounded-lg flex items-center justify-center transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${isStepDone
              ? "bg-success text-success-foreground"
              : "border border-muted-foreground/40 hover:border-primary text-transparent"
              } disabled:cursor-not-allowed`}
            title={
              isStepDone
                ? "Mark incomplete"
                : isSkipped
                  ? "Complete and unskip routine"
                  : "Mark step completed"
            }
          >
            {mutatingStepId === (singleStep.id || singleStep._id) ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />
            ) : isStepDone ? (
              <Check className="w-3.5 h-3.5 stroke-[2.5]" />
            ) : null}
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`text-sm font-medium leading-tight truncate ${isStepDone || isSkipped
                  ? "line-through text-muted-foreground"
                  : "text-foreground"
                  }`}
              >
                {routineTitle}
              </span>

              {/* Target time */}
              {timeDisplay && (
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground font-medium tabular-nums">
                  <Clock className="w-3 h-3" />
                  {timeDisplay}
                </span>
              )}

              {/* Estimated duration */}
              {(singleStep.estimatedMinutes || occurrence.estimatedMinutes) > 0 && (
                <span className="text-[11px] text-muted-foreground font-medium tabular-nums">
                  ~{singleStep.estimatedMinutes || occurrence.estimatedMinutes}m
                </span>
              )}

              {/* Skipped Badge */}
              {isSkipped && (
                <span className="text-[10px] uppercase font-semibold px-2 py-0.5 rounded-md bg-muted text-muted-foreground border border-border/50">
                  Skipped
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Right side actions: Unskip / Focus / Skip */}
        <div className="flex items-center gap-1 shrink-0">
          {/* Explicit Unskip button when skipped */}
          {isSkipped && onUnskipOccurrence && (
            <button
              type="button"
              disabled={isUnskipping}
              onClick={handleUnskipClick}
              aria-label={`Restore skipped routine ${routineTitle}`}
              className="text-xs font-medium text-primary hover:text-primary/90 bg-primary/10 hover:bg-primary/15 px-2 py-1 rounded-lg transition-colors flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title="Restore skipped routine"
            >
              {isUnskipping ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <>
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="text-[11px]">Unskip</span>
                </>
              )}
            </button>
          )}

          {/* Focus action when eligible */}
          {!isStepDone && !isSkipped && !isCompleted && onStartFocusStep && (
            <button
              type="button"
              data-testid={`focus-step-${singleStep.id || singleStep._id}`}
              disabled={mutatingStepId === (singleStep.id || singleStep._id) || isSkipping || isUnskipping}
              onClick={() => onStartFocusStep(occurrence, singleStep)}
              aria-label={`Start Focus on ${routineTitle}`}
              className="text-xs font-semibold text-primary hover:text-primary/90 bg-primary/10 hover:bg-primary/15 px-2.5 py-1 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title="Start Focus for this routine step"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span className="text-[11px]">Focus</span>
            </button>
          )}

          {/* Skip action when active */}
          {!isCompleted && !isSkipped && (
            <button
              type="button"
              disabled={isSkipping}
              onClick={handleSkipClick}
              aria-label={`Skip ${routineTitle} for today`}
              className="text-xs text-muted-foreground hover:text-foreground px-1.5 py-1 rounded-md transition-opacity opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100 focus-visible:opacity-100 flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title="Skip this occurrence today"
            >
              {isSkipping ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <>
                  <FastForward className="w-3.5 h-3.5" />
                  <span className="text-[11px] hidden sm:inline">Skip</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>
    );
  }

  // Case 2: Multi-step routine expandable card
  return (
    <div
      className={`rounded-2xl border transition-colors overflow-hidden ${isCompleted
        ? "bg-success/8 border-success/25"
        : isSkipped
          ? "bg-muted/30 border-border/60"
          : isInProgress
            ? "bg-card border-primary/30 shadow-xs"
            : "bg-card border-border shadow-2xs"
        }`}
    >
      {/* Header bar */}
      <div className="p-4 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setIsExpanded((prev) => !prev)}
          aria-expanded={isExpanded}
          aria-controls={steps.length > 0 ? checklistId : undefined}
          className="flex items-center gap-3 min-w-0 flex-1 text-left rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div
            className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${isCompleted
              ? "bg-success/15 text-success"
              : isInProgress
                ? "bg-primary/10 text-primary"
                : "bg-secondary text-muted-foreground"
              }`}
          >
            <ListChecks className="w-4 h-4" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h4
                className={`text-sm font-semibold tracking-tight truncate ${isCompleted || isSkipped
                  ? "line-through text-muted-foreground"
                  : "text-foreground"
                  }`}
              >
                {routineTitle}
              </h4>

              {/* Status pill */}
              <span
                className={`text-[10px] font-semibold uppercase px-2 py-0.5 rounded-full border ${isCompleted
                  ? "bg-success/10 text-success border-success/25"
                  : isSkipped
                    ? "bg-muted text-muted-foreground border-border"
                    : isInProgress
                      ? "bg-primary/10 text-primary border-primary/20"
                      : "bg-secondary text-muted-foreground border-border/50"
                  }`}
              >
                {isCompleted
                  ? "Completed"
                  : isSkipped
                    ? "Skipped"
                    : isInProgress
                      ? "In Progress"
                      : "Pending"}
              </span>

              {/* Target time */}
              {timeDisplay && (
                <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground font-medium tabular-nums">
                  <Clock className="w-3 h-3" />
                  {timeDisplay}
                </span>
              )}
            </div>

            {/* Step progress summary */}
            <div className="flex items-center gap-2 mt-1">
              <span className="text-xs text-muted-foreground font-medium tabular-nums">
                {occurrence.completedSteps} of {occurrence.totalSteps} steps completed
              </span>
              <div className="w-16 h-1.5 rounded-full bg-secondary overflow-hidden shrink-0">
                <div
                  className={`h-full motion-safe:transition-[width] motion-safe:duration-300 ${isCompleted ? "bg-success" : "bg-primary"
                    }`}
                  style={{
                    width: `${Math.min(
                      100,
                      Math.round(
                        (occurrence.completedSteps / Math.max(1, occurrence.totalSteps)) * 100
                      )
                    )}%`,
                  }}
                />
              </div>
            </div>
          </div>
        </button>

        {/* Right side controls: Unskip / Skip + Expand Chevron */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Explicit Unskip button when skipped */}
          {isSkipped && onUnskipOccurrence && (
            <button
              type="button"
              disabled={isUnskipping}
              onClick={handleUnskipClick}
              aria-label={`Restore skipped routine ${routineTitle}`}
              className="text-xs font-medium text-primary hover:text-primary/90 bg-primary/10 hover:bg-primary/15 px-2 py-1 rounded-lg transition-colors flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title="Restore skipped routine"
            >
              {isUnskipping ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <>
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span className="text-[11px]">Unskip</span>
                </>
              )}
            </button>
          )}

          {/* Skip action when active */}
          {!isCompleted && !isSkipped && (
            <button
              type="button"
              disabled={isSkipping}
              onClick={handleSkipClick}
              aria-label={`Skip ${routineTitle} for today`}
              className="text-xs text-muted-foreground hover:text-foreground p-1.5 rounded-lg transition-colors flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              title="Skip this occurrence today"
            >
              {isSkipping ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <>
                  <FastForward className="w-3.5 h-3.5" />
                  <span className="text-[11px] hidden sm:inline">Skip</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            aria-expanded={isExpanded}
            aria-controls={steps.length > 0 ? checklistId : undefined}
            aria-label={
              isExpanded
                ? `Collapse ${routineTitle} checklist`
                : `Expand ${routineTitle} checklist`
            }
            className="p-1.5 text-muted-foreground hover:text-foreground rounded-lg transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            title={isExpanded ? "Collapse checklist" : "Expand checklist"}
          >
            {isExpanded ? (
              <ChevronUp className="w-4 h-4" />
            ) : (
              <ChevronDown className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {/* Expandable checklist steps (progressive disclosure instead of nested scrollbar) */}
      {isExpanded && steps.length > 0 && (
        <div
          id={checklistId}
          className="px-4 pb-4 pt-1 space-y-1.5 border-t border-border/50 bg-secondary/10"
        >
          <div className="text-[10px] uppercase font-semibold text-muted-foreground tracking-wider pt-2 pb-1">
            Checklist Steps
          </div>
          {visibleSteps.map((step, idx) => {
            const isStepDone = step.status === "completed";
            const stepId = step.id || step._id;
            const stepTitle =
              step.title || step.titleSnapshot || step.snapshotTitle || "Step";
            const isMutatingThis = mutatingStepId === stepId;

            return (
              <div
                key={stepId || idx}
                className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors ${isStepDone
                  ? "bg-success/8 border-success/25"
                  : "bg-background border-border/70 hover:border-border"
                  }`}
              >
                <button
                  type="button"
                  disabled={isMutatingThis || isSkipping || isUnskipping}
                  onClick={() => handleStepClick(step)}
                  aria-pressed={isStepDone}
                  aria-label={
                    isStepDone
                      ? `Mark step ${stepTitle} as incomplete`
                      : `Mark step ${stepTitle} as completed`
                  }
                  className="flex items-center justify-between gap-2.5 min-w-0 flex-1 text-left rounded-lg cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <span
                      aria-hidden="true"
                      className={`w-5 h-5 rounded-lg flex items-center justify-center transition-colors shrink-0 ${isStepDone
                        ? "bg-success text-success-foreground"
                        : "border border-muted-foreground/40 text-transparent"
                        }`}
                    >
                      {isMutatingThis ? (
                        <Loader2 className="w-3 h-3 animate-spin text-muted-foreground" />
                      ) : isStepDone ? (
                        <Check className="w-3 h-3 stroke-[2.5]" />
                      ) : null}
                    </span>

                    <span
                      className={`text-xs font-medium truncate ${isStepDone ? "line-through text-muted-foreground" : "text-foreground"
                        }`}
                    >
                      {stepTitle}
                    </span>
                  </div>

                  {step.estimatedMinutes && (
                    <span className="text-[10px] text-muted-foreground font-medium tabular-nums shrink-0">
                      ~{step.estimatedMinutes}m
                    </span>
                  )}
                </button>

                {!isStepDone && !isSkipped && !isCompleted && onStartFocusStep && (
                  <button
                    type="button"
                    data-testid={`focus-step-${stepId}`}
                    disabled={isMutatingThis || isSkipping || isUnskipping}
                    onClick={() => onStartFocusStep(occurrence, step)}
                    aria-label={`Start Focus on step ${stepTitle}`}
                    className="h-6 px-2 text-[11px] font-semibold text-primary hover:text-primary/90 bg-primary/10 hover:bg-primary/15 rounded-md transition-colors flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    title="Start Focus for this routine step"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>Focus</span>
                  </button>
                )}
              </div>
            );
          })}
          {hasOverflowSteps && (
            <button
              type="button"
              onClick={() => setShowAllSteps((prev) => !prev)}
              className="w-full py-1.5 text-xs font-medium text-primary hover:text-primary/80 text-center rounded-lg hover:bg-secondary/40 transition-colors cursor-pointer"
            >
              {showAllSteps
                ? "Show fewer steps"
                : `Show all ${steps.length} steps (${hiddenStepsCount} more)`}
            </button>
          )}
        </div>
      )}
    </div>
  );
});

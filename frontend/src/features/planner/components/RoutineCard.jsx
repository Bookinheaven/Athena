import React, { useState } from "react";
import {
  Repeat,
  Clock,
  Edit2,
  Trash2,
  Pause,
  Play,
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronUp,
  ListOrdered,
  MoreHorizontal,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card.jsx";
import { Button } from "@/components/ui/button.jsx";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu.jsx";
import {
  formatRecurrence,
  formatTargetTime,
  getNextScheduledLabel,
} from "../utils/routineUtils.js";

export default React.memo(function RoutineCard({
  routine,
  goals = [],
  linkedGoal: linkedGoalProp,
  onEdit,
  onToggleStatus,
  onArchive,
  onDelete,
}) {
  const [stepsExpanded, setStepsExpanded] = useState(false);

  const rawGoalId = routine.goalId || routine.goal;
  const resolvedGoalId =
    rawGoalId && typeof rawGoalId === "object"
      ? rawGoalId._id || rawGoalId.id
      : rawGoalId;
  const linkedGoal =
    linkedGoalProp !== undefined
      ? linkedGoalProp
      : goals.find((g) => String(g._id || g.id) === String(resolvedGoalId || "")) ||
        (typeof rawGoalId === "object" ? rawGoalId : null);

  const recurrenceDisplay = routine.recurrenceType
    ? formatRecurrence(routine.recurrenceType, routine.recurrenceDays)
    : null;
  const timeDisplay = formatTargetTime(routine.targetTime);
  const nextScheduled = getNextScheduledLabel(routine);
  const steps = Array.isArray(routine.steps) ? routine.steps : [];
  const isActive = routine.status === "active";
  const isPaused = routine.status === "paused";
  const isArchived = routine.status === "archived";

  return (
    <Card className="border-border/80 bg-card hover:border-border transition-colors shadow-xs rounded-2xl overflow-hidden group flex flex-col justify-between">
      <CardContent className="p-5 sm:p-6 space-y-4">
        {/* Top Row: Spacious Title + Discoverable Primary Controls + More Menu */}
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-1.5 flex-1 min-w-0">
            <div className="flex items-start gap-2.5">
              <h3 className="text-base sm:text-lg font-semibold text-foreground tracking-tight leading-snug break-words flex-1 min-w-0">
                {routine.title}
              </h3>
              <span
                className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold border shrink-0 mt-0.5 ${
                  isActive
                    ? "bg-success/10 text-success border-success/20"
                    : isPaused
                    ? "bg-warning/10 text-warning border-warning/20"
                    : "bg-muted text-muted-foreground border-border"
                }`}
              >
                {isActive ? "Active" : isPaused ? "Paused" : "Archived"}
              </span>
            </div>

            {routine.description && (
              <p className="text-xs text-muted-foreground line-clamp-2 leading-relaxed">
                {routine.description}
              </p>
            )}
          </div>

          {/* Action Controls: Pause/Resume, Edit + Overflow Menu for Archive & Delete */}
          <div className="flex items-center gap-0.5 shrink-0">
            {!isArchived && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                onClick={() => onToggleStatus(routine)}
                className="h-8 w-8 rounded-xl text-muted-foreground hover:text-foreground"
                title={isActive ? "Pause routine" : "Resume routine"}
                aria-label={isActive ? `Pause ${routine.title}` : `Resume ${routine.title}`}
              >
                {isActive ? (
                  <Pause className="w-4 h-4 text-warning" />
                ) : (
                  <Play className="w-4 h-4 text-success" />
                )}
              </Button>
            )}

            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => onEdit(routine)}
              className="h-8 w-8 rounded-xl text-muted-foreground hover:text-foreground"
              title="Edit routine"
              aria-label={`Edit ${routine.title}`}
            >
              <Edit2 className="w-4 h-4" />
            </Button>

            <DropdownMenu>
              <DropdownMenuTrigger
                className="inline-flex items-center justify-center h-8 w-8 rounded-xl text-muted-foreground hover:text-foreground hover:bg-secondary/60 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`More actions for ${routine.title}`}
                title="More actions"
              >
                <MoreHorizontal className="w-4 h-4" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="w-44 p-1.5 bg-popover border border-border shadow-xl rounded-xl"
              >
                <DropdownMenuItem
                  onClick={() => onArchive(routine)}
                  className="flex items-center gap-2 px-2.5 py-1.5 text-xs rounded-lg cursor-pointer"
                >
                  {isArchived ? (
                    <>
                      <ArchiveRestore className="w-3.5 h-3.5 text-primary" />
                      <span>Restore routine</span>
                    </>
                  ) : (
                    <>
                      <Archive className="w-3.5 h-3.5" />
                      <span>Archive routine</span>
                    </>
                  )}
                </DropdownMenuItem>
                <DropdownMenuSeparator className="my-1" />
                <DropdownMenuItem
                  onClick={() => onDelete(routine)}
                  className="flex items-center gap-2 px-2.5 py-1.5 text-xs rounded-lg text-destructive focus:text-destructive cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete routine</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* Concise Schedule, Duration & Next Rhythm Row */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          {recurrenceDisplay && (
            <span className="inline-flex items-center gap-1.5 text-foreground/90 font-medium">
              <Repeat className="w-3.5 h-3.5 text-muted-foreground" />
              {recurrenceDisplay}
            </span>
          )}
          {timeDisplay && (
            <span className="inline-flex items-center gap-1 tabular-nums">
              <Clock className="w-3 h-3" />
              {timeDisplay}
            </span>
          )}
          {routine.estimatedMinutes != null && (
            <span className="font-mono text-[11px] tabular-nums">
              ~{routine.estimatedMinutes}m
            </span>
          )}
          {nextScheduled && (
            <span className="text-[11px] font-medium text-primary">
              {nextScheduled}
            </span>
          )}
        </div>

        {/* Footer meta: Linked Goal + Steps toggle (disabled/hidden when empty) */}
        <div className="flex items-center justify-between pt-2.5 border-t border-border/60 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            {linkedGoal ? (
              <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-secondary/50 text-foreground font-medium max-w-full">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: linkedGoal.color || "var(--primary)" }}
                />
                <span className="truncate max-w-[180px]">{linkedGoal.title}</span>
              </div>
            ) : (
              <span className="text-muted-foreground/70">No goal linked</span>
            )}
          </div>

          {steps.length > 0 ? (
            <button
              type="button"
              aria-expanded={stepsExpanded}
              onClick={() => setStepsExpanded((p) => !p)}
              className="flex items-center gap-1 text-xs font-medium text-primary hover:text-primary/80 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-md px-1 py-0.5"
            >
              <ListOrdered className="w-3.5 h-3.5" />
              <span className="tabular-nums">
                {steps.length} {steps.length === 1 ? "step" : "steps"}
              </span>
              {stepsExpanded ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          ) : (
            <span className="flex items-center gap-1 text-xs text-muted-foreground/70 shrink-0">
              <ListOrdered className="w-3.5 h-3.5" />
              <span>No steps</span>
            </span>
          )}
        </div>

        {/* Expanded Checklist Steps Preview */}
        {stepsExpanded && steps.length > 0 && (
          <div className="pt-2 space-y-1.5 border-t border-dashed border-border/60">
            <div className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wider">
              Checklist Steps:
            </div>
            <div className="space-y-1">
              {steps.map((step, idx) => (
                <div
                  key={step.id || step._id || idx}
                  className="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg bg-secondary/30 text-xs"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-4 h-4 rounded-full bg-secondary text-secondary-foreground text-[10px] font-mono flex items-center justify-center font-bold shrink-0 tabular-nums">
                      {idx + 1}
                    </span>
                    <span className="text-foreground break-words">{step.title}</span>
                  </div>
                  {step.estimatedMinutes != null && (
                    <span className="text-[10px] text-muted-foreground font-mono font-medium shrink-0 tabular-nums">
                      ~{step.estimatedMinutes}m
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
});

import { useState, useMemo, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
  Play,
  Check,
  Target,
  Calendar,
  Plus,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card.jsx";
import { Button } from "@/components/ui/button.jsx";
import { Badge } from "@/components/ui/badge.jsx";
import { APP_CONFIG } from "@/config/branding";
import { buildTaskMap, getParentTitle } from "../../planner/utils/taskHierarchy.js";
import { buildGoalsMap, resolveGoalObject } from "../utils/daySummary.js";

const PRIORITY_BADGE_STYLES = {
  high: "bg-destructive/10 text-destructive border-destructive/25",
  medium: "bg-warning/10 text-warning border-warning/25",
  low: "bg-info/10 text-info border-info/25",
};

const PRIORITY_LABELS = {
  high: "High Priority",
  medium: "Medium Priority",
  low: "Low Priority",
};

export default function NextAction({
  nextTask,
  todayTasks = [],
  allTasks = null,
  completedTasks = [],
  goals = [],
  onStartFocus,
  onToggleStatus = null,
  onOpenQuickAdd,
}) {
  const navigate = useNavigate();
  const [isMarkingDone, setIsMarkingDone] = useState(false);
  const [completeError, setCompleteError] = useState("");

  const nextTaskId = nextTask?._id || nextTask?.id || null;

  useEffect(() => {
    setCompleteError("");
    setIsMarkingDone(false);
  }, [nextTaskId]);

  const goalsById = useMemo(() => buildGoalsMap(goals), [goals]);
  const taskMap = useMemo(
    () => buildTaskMap(Array.isArray(allTasks) ? allTasks : todayTasks),
    [allTasks, todayTasks]
  );

  const resolvedGoal = useMemo(
    () => (nextTask ? resolveGoalObject(nextTask.goal, goalsById) : null),
    [nextTask, goalsById]
  );
  const parentTitle = useMemo(() => {
    if (!nextTask) return null;
    return getParentTitle(nextTask, taskMap) || nextTask.parentTitle || null;
  }, [nextTask, taskMap]);

  const handleMarkDone = async () => {
    if (!nextTask || !onToggleStatus || isMarkingDone) return;
    setCompleteError("");
    setIsMarkingDone(true);
    try {
      const result = await onToggleStatus(nextTaskId, nextTask.status);
      if (
        result &&
        result.ok === false &&
        !result.duplicate &&
        !result.pendingConfirmation
      ) {
        setCompleteError(result.error || "Could not mark task as completed.");
      }
    } catch (err) {
      setCompleteError(err?.message || "Could not mark task as completed.");
    } finally {
      setIsMarkingDone(false);
    }
  };

  const allCompleted =
    todayTasks.length > 0 && completedTasks.length === todayTasks.length;

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          Next Action
        </h2>
        {nextTask && (
          <span className="text-xs font-medium text-muted-foreground">
            Ready to focus
          </span>
        )}
      </div>

      {nextTask ? (
        <Card className="border-border bg-card hover:border-primary/40 transition-colors shadow-xs rounded-2xl">
          <CardContent className="p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2.5 max-w-3xl min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                {nextTask.goal && (
                  <Badge
                    variant="secondary"
                    className="rounded-md px-2.5 py-0.5 text-xs font-medium"
                  >
                    {resolvedGoal?.title || "Project Task"}
                  </Badge>
                )}
                {nextTask.priority && PRIORITY_LABELS[nextTask.priority] && (
                  <Badge
                    variant="outline"
                    className={`rounded-md px-2.5 py-0.5 text-xs font-medium ${
                      PRIORITY_BADGE_STYLES[nextTask.priority]
                    }`}
                  >
                    {PRIORITY_LABELS[nextTask.priority]}
                  </Badge>
                )}
                {nextTask.estimatedMinutes != null && (
                  <span className="text-xs font-mono font-medium text-muted-foreground tabular-nums">
                    ~{nextTask.estimatedMinutes}m
                  </span>
                )}
              </div>

              {parentTitle && (
                <p className="text-xs text-muted-foreground truncate">
                  {parentTitle} › <span className="sr-only">{nextTask.title}</span>
                </p>
              )}

              <h3 className="text-xl sm:text-2xl font-semibold tracking-tight text-card-foreground leading-snug">
                {nextTask.title}
              </h3>

              {nextTask.description && (
                <p className="text-sm text-muted-foreground line-clamp-2 max-w-2xl">
                  {nextTask.description}
                </p>
              )}

              {completeError && (
                <div
                  role="alert"
                  className="flex items-center gap-1.5 text-xs font-medium text-destructive pt-1"
                >
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{completeError}</span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <Button
                type="button"
                size="lg"
                className="gap-2.5 font-semibold px-7 h-12 rounded-xl text-base shadow-sm"
                onClick={() => onStartFocus(nextTask)}
              >
                <Play className="w-4 h-4 fill-current" />
                Start Focus
              </Button>
              {onToggleStatus && (
                <Button
                  type="button"
                  variant="outline"
                  size="lg"
                  disabled={isMarkingDone}
                  className="gap-2 font-medium px-4 h-12 rounded-xl text-sm"
                  onClick={handleMarkDone}
                  aria-label={`Mark ${nextTask.title} done`}
                >
                  {isMarkingDone ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Check className="w-4 h-4" />
                  )}
                  Mark Done
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      ) : allCompleted ? (
        /* All Tasks Completed State */
        <Card className="border-border bg-card shadow-xs rounded-2xl">
          <CardContent className="p-8 flex flex-col sm:flex-row items-center justify-between gap-6 text-center sm:text-left">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-success/10 text-success flex items-center justify-center shrink-0">
                <Check className="w-6 h-6 stroke-[2.5]" />
              </div>
              <div className="space-y-1">
                <h3 className="text-lg font-semibold text-foreground">
                  All today's tasks completed
                </h3>
                <p className="text-sm text-muted-foreground tabular-nums">
                  You've completed all {todayTasks.length} planned tasks for today.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <Button
                variant="outline"
                className="rounded-xl font-medium"
                onClick={onOpenQuickAdd}
              >
                <Plus className="w-4 h-4 mr-1.5" />
                Add task
              </Button>
              <Button
                variant="secondary"
                className="rounded-xl font-medium"
                onClick={() => navigate("/planner")}
              >
                Plan more work
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        /* Empty State */
        <Card className="border-border bg-card shadow-xs rounded-2xl">
          <CardContent className="p-8 sm:p-10 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-2 max-w-xl">
              <div className="w-10 h-10 rounded-xl bg-primary/10 text-primary flex items-center justify-center mb-3">
                <Target className="w-5 h-5" />
              </div>
              <h3 className="text-lg sm:text-xl font-semibold text-card-foreground">
                No work planned yet
              </h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Choose what you want to accomplish today and {APP_CONFIG.shortName} will help
                you move from planning into focused execution.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 shrink-0">
              <Button
                className="rounded-xl font-semibold gap-2 h-11 px-6 shadow-xs"
                onClick={() => navigate("/planner")}
              >
                <Calendar className="w-4 h-4" />
                Plan your day
              </Button>
              <Button
                variant="outline"
                className="rounded-xl font-medium h-11 px-5"
                onClick={onOpenQuickAdd}
              >
                <Plus className="w-4 h-4 mr-1.5" />
                Add a task
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </section>
  );
}

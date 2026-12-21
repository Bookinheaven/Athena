import React, { useState } from "react";
import {
  CheckCircle2,
  Circle,
  Play,
  MoreHorizontal,
  CalendarX,
  ArrowUpRight,
} from "lucide-react";
import { Button } from "@/components/ui/button.jsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu.jsx";

export default React.memo(function TodayTaskItem({
  task,
  goalObj,
  parentTitle = null,
  onToggleStatus,
  onStartFocus,
  onUnplanTask = null,
  onOpenInPlanner = null,
}) {
  const [isUnplanning, setIsUnplanning] = useState(false);
  const isCompleted = task.status === "completed";
  const resolvedParentTitle = parentTitle || task.parentTitle || null;
  const taskId = task._id || task.id;
  const hasMenuActions = Boolean(onUnplanTask || onOpenInPlanner);

  const handleUnplanClick = async () => {
    if (!onUnplanTask || isUnplanning) return;
    setIsUnplanning(true);
    try {
      await onUnplanTask(taskId);
    } finally {
      setIsUnplanning(false);
    }
  };

  return (
    <div
      className={`group flex items-center justify-between gap-3 p-3.5 sm:p-4 rounded-xl border transition-colors duration-150 ${
        isCompleted
          ? "bg-secondary/35 border-border/40"
          : "bg-card border-border hover:border-border/80 shadow-2xs"
      }`}
    >
      {/* Left: Checkbox + Title + Metadata */}
      <div className="flex items-center gap-3.5 min-w-0 flex-1">
        <button
          type="button"
          onClick={() => onToggleStatus(taskId, task.status)}
          className="shrink-0 rounded-full text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1"
          aria-pressed={isCompleted}
          aria-label={
            isCompleted
              ? `Mark ${task.title} as incomplete`
              : `Mark ${task.title} as completed`
          }
        >
          {isCompleted ? (
            <CheckCircle2 className="w-5 h-5 text-success" />
          ) : (
            <Circle className="w-5 h-5 hover:text-primary transition-colors" />
          )}
        </button>

        <div className="min-w-0 flex-1 space-y-1">
          {resolvedParentTitle && (
            <p className="text-[11px] text-muted-foreground truncate">
              {resolvedParentTitle} › <span className="sr-only">{task.title}</span>
            </p>
          )}
          <p
            className={`text-sm font-medium truncate ${
              isCompleted
                ? "line-through text-muted-foreground"
                : "text-card-foreground"
            }`}
          >
            {task.title}
          </p>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {goalObj && (
              <span className="font-medium text-foreground/80">
                {goalObj.title}
              </span>
            )}
            {goalObj && task.priority === "high" && <span>·</span>}
            {task.priority === "high" && (
              <span className="text-destructive font-medium">High</span>
            )}
            {task.estimatedMinutes != null && (
              <>
                {(goalObj || task.priority === "high") && <span>·</span>}
                <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
                  ~{task.estimatedMinutes}m
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Right: Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        {!isCompleted && (
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Focus on ${task.title}`}
            className="h-8 px-2.5 text-xs font-semibold gap-1.5 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100 focus-visible:opacity-100 transition-opacity rounded-lg"
            onClick={() => onStartFocus(task)}
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            Focus
          </Button>
        )}

        {hasMenuActions && (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`More actions for ${task.title}`}
              title="Task actions"
              className="inline-flex items-center justify-center h-8 w-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary/70 opacity-100 [@media(hover:hover)]:opacity-70 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring transition-opacity cursor-pointer"
            >
              <MoreHorizontal className="w-4 h-4" />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-48 p-1.5 bg-popover/95 backdrop-blur-xl border border-border/80 shadow-xl rounded-2xl"
            >
              {onUnplanTask && (
                <DropdownMenuItem
                  disabled={isUnplanning}
                  onClick={handleUnplanClick}
                  className="flex items-center gap-2 px-2.5 py-1.5 text-xs rounded-xl cursor-pointer text-foreground"
                >
                  <CalendarX className="w-3.5 h-3.5 text-warning shrink-0" />
                  <span>Unplan from Today</span>
                </DropdownMenuItem>
              )}
              {onOpenInPlanner && (
                <DropdownMenuItem
                  onClick={() => onOpenInPlanner(task)}
                  className="flex items-center gap-2 px-2.5 py-1.5 text-xs rounded-xl cursor-pointer text-foreground"
                >
                  <ArrowUpRight className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
                  <span>Open in Planner</span>
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
});

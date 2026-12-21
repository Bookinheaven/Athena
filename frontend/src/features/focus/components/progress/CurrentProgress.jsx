import React from "react";
import { Clock, Activity, CheckCircle2, X, Target, Coffee } from "lucide-react";

export const CurrentProgress = ({
  todos = [],
  show = true,
  onClose,
  hideHeader = false,
  runtime,
  config = {},
}) => {
  if (!show) return null;

  const statusScope = config?.statusScope === "not_started" ? "Not Started" : "In Progress";
  const showSegmentCard = config?.showSegmentCard !== false;
  const showFooterSummary = config?.showFooterSummary !== false;
  const compactItems = Boolean(config?.compactItems);
  const customTitle = config?.customTitle?.trim() || "Current Focus";

  const scopedTasks = todos.filter((t) => t.status === statusScope);

  const currentSegment = runtime?.currentSegment || null;
  const segments = runtime?.segments || [];
  const segmentIndex = runtime?.segmentIndex ?? 0;
  const isBreak = currentSegment?.type === "break";

  return (
    <div className="flex flex-col h-full w-full bg-transparent">
      {!hideHeader && (
        <div className="flex justify-between items-center px-5 py-4 border-b border-border shrink-0">
          <h3 className="text-base font-semibold text-foreground flex items-center gap-2">
            <Activity className="w-4 h-4 text-primary" />
            {customTitle}
          </h3>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close current focus"
              className="p-1 hover:bg-secondary rounded-md transition text-muted-foreground hover:text-foreground"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      <div className={`flex-1 overflow-y-auto custom-scrollbar min-h-0 ${hideHeader ? (compactItems ? "p-1 space-y-2.5" : "p-1.5 space-y-4") : "p-5 space-y-5"}`}>
        {/* Active Segment Status (derived from runtime) */}
        {showSegmentCard && currentSegment && (
          <div className="p-3.5 rounded-xl border border-primary/20 bg-primary/5">
            <div className="flex items-center justify-between text-xs font-semibold mb-1">
              <span className="flex items-center gap-1.5 text-primary">
                {isBreak ? <Coffee size={13} /> : <Target size={13} />}
                {isBreak ? "Break Interval" : `Focus Block ${segmentIndex + 1}`}
              </span>
              {segments.length > 1 && (
                <span className="text-muted-foreground text-[10px]">
                  Segment {segmentIndex + 1} / {segments.length}
                </span>
              )}
            </div>
            <p className="text-[11px] text-muted-foreground">
              {isBreak
                ? "Relax, hydrate, and get ready for the next block."
                : `Focusing on ${runtime?.sessionTitle || "current task"}.`}
            </p>
          </div>
        )}

        {/* Scoped Tasks */}
        <div>
          <h4 className="text-xs font-bold text-muted-foreground uppercase tracking-wider mb-3">
            {statusScope === "Not Started" ? "Queued Tasks" : "Active Task Checklist"}
          </h4>

          {scopedTasks.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-8 text-muted-foreground opacity-70">
              <CheckCircle2 className="w-10 h-10 mb-2 stroke-[1.5]" />
              <p className="text-sm font-medium">
                {statusScope === "Not Started" ? "No queued tasks" : "No active tasks"}
              </p>
              <p className="text-xs mt-1 text-center">
                {statusScope === "Not Started"
                  ? "New or not-started session tasks will appear here."
                  : (
                    <>
                      Set a task to "In Progress" <br /> from your Task List.
                    </>
                  )}
              </p>
            </div>
          ) : (
            <div className={compactItems ? "space-y-2" : "space-y-3"}>
              {scopedTasks.map((todo) => (
                <div
                  key={todo.id}
                  className={`group relative rounded-xl border border-warning/25 bg-warning/5 transition-all duration-300 hover:bg-warning/10 hover:shadow-md ${
                    compactItems ? "p-2.5" : "p-3.5"
                  }`}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 overflow-hidden flex-1">
                      <div className="relative flex items-center justify-center w-8 h-8 rounded-full bg-warning/20 text-warning shrink-0">
                        <Clock className="w-4 h-4 relative z-10" />
                        <span className="absolute inset-0 rounded-full border border-warning motion-safe:animate-ping opacity-30"></span>
                      </div>

                      <div className="flex-1 overflow-hidden">
                        <h4 className="font-semibold text-foreground text-sm truncate">
                          {todo.title || todo.text}
                        </h4>
                        <p className="text-[10px] text-warning font-medium uppercase tracking-wider mt-0.5">
                          {statusScope}
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="absolute bottom-0 left-0 h-[2px] w-full bg-gradient-to-r from-transparent via-warning/50 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500"></div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {showFooterSummary && scopedTasks.length > 0 && (
        <div className="px-5 py-3 border-t border-border bg-muted/30 shrink-0">
          <div className="flex justify-between items-center text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
            <span>
              {scopedTasks.length} task{scopedTasks.length !== 1 && "s"} {statusScope === "Not Started" ? "queued" : "ongoing"}
            </span>
            <span className="flex items-center gap-1.5 text-warning">
              <span className="w-2 h-2 rounded-full bg-warning motion-safe:animate-pulse"></span>
              {statusScope === "Not Started" ? "Queued" : "Active"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};

export default CurrentProgress;

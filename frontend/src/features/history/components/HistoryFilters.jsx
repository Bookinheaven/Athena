import React from "react";
import { Filter, X } from "lucide-react";

const OUTCOME_LABELS = {
  all: "All Outcomes",
  completed: "Completed",
  partial: "Partial",
  abandoned: "Abandoned",
};

export function getOutcomeFilterLabel(completionType = "all") {
  return OUTCOME_LABELS[completionType] || completionType;
}

/**
 * Filter controls for Focus Sessions list.
 * Only uses filters strictly supported by the backend:
 * - completionType ('all' | 'completed' | 'partial' | 'abandoned')
 */
export function HistoryFilters({
  completionType = "all",
  onCompletionTypeChange,
  onResetFilters,
}) {
  const isFiltered = Boolean(completionType && completionType !== "all");

  const handleReset = () => {
    if (onResetFilters) {
      onResetFilters();
    } else {
      onCompletionTypeChange?.("all");
    }
  };

  return (
    <div className="flex items-center gap-2">
      <Filter className="w-3.5 h-3.5 text-muted-foreground/80 shrink-0" />
      <span className="text-xs text-muted-foreground font-medium hidden sm:inline">Outcome:</span>
      <select
        aria-label="Filter focus sessions by outcome"
        value={completionType}
        onChange={(e) => onCompletionTypeChange?.(e.target.value)}
        className="text-xs bg-muted/30 border border-border/70 rounded-lg px-2.5 py-1 text-foreground font-medium focus:outline-none focus:ring-1 focus:ring-primary hover:bg-muted/50 transition-colors cursor-pointer"
      >
        <option value="all">All Outcomes</option>
        <option value="completed">Completed</option>
        <option value="partial">Partial</option>
        <option value="abandoned">Abandoned</option>
      </select>
      {isFiltered && (
        <button
          type="button"
          onClick={handleReset}
          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-border/70 bg-secondary/50 hover:bg-secondary text-[11px] font-medium text-foreground transition-colors cursor-pointer"
          aria-label="Reset outcome filter"
        >
          <X className="w-3 h-3" />
          <span>Reset</span>
        </button>
      )}
    </div>
  );
}

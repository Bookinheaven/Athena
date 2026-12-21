import React from "react";
import { Check, ChevronDown, Filter, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const OUTCOME_OPTIONS = [
  { id: "all", label: "All Outcomes" },
  { id: "completed", label: "Completed" },
  { id: "partial", label: "Partial" },
  { id: "abandoned", label: "Abandoned" },
];

const OUTCOME_LABELS = Object.fromEntries(
  OUTCOME_OPTIONS.map((opt) => [opt.id, opt.label])
);

export function getOutcomeFilterLabel(completionType = "all") {
  return OUTCOME_LABELS[completionType] || completionType;
}

/**
 * Filter controls for Focus Sessions list.
 * Uses a Tasks-Sort-style DropdownMenu trigger and supports only backend-backed
 * completionType values ('all' | 'completed' | 'partial' | 'abandoned').
 */
export const HistoryFilters = React.memo(function HistoryFilters({
  completionType = "all",
  onCompletionTypeChange,
  onResetFilters,
}) {
  const isFiltered = Boolean(completionType && completionType !== "all");
  const currentLabel = getOutcomeFilterLabel(completionType);

  const handleReset = () => {
    if (onResetFilters) {
      onResetFilters();
    } else {
      onCompletionTypeChange?.("all");
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 min-w-0">
      <DropdownMenu>
        <DropdownMenuTrigger
          data-testid="history-outcome-filter-trigger"
          aria-label="Filter focus sessions by outcome"
          title="Filter focus sessions by outcome"
          className={`flex items-center gap-1.5 h-8 px-3 rounded-xl border text-xs font-medium motion-safe:transition-colors cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
            isFiltered
              ? "bg-primary/10 border-primary/30 text-primary font-semibold"
              : "bg-card border-border text-foreground hover:bg-secondary/60"
          }`}
        >
          <Filter className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{currentLabel}</span>
          <ChevronDown className="w-3 h-3 opacity-70 shrink-0" aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="w-48 p-1.5 bg-popover border border-border shadow-xl rounded-2xl"
        >
          <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Outcome
          </div>
          {OUTCOME_OPTIONS.map((opt) => (
            <DropdownMenuItem
              key={opt.id}
              data-testid={`history-outcome-option-${opt.id}`}
              onClick={() => onCompletionTypeChange?.(opt.id)}
              className={`flex items-center justify-between px-2.5 py-1.5 text-xs rounded-xl cursor-pointer ${
                completionType === opt.id
                  ? "bg-accent font-semibold text-foreground"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <span>{opt.label}</span>
              {completionType === opt.id && (
                <Check className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
              )}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      {isFiltered && (
        <Button
          type="button"
          variant="outline"
          size="xs"
          onClick={handleReset}
          className="rounded-xl gap-1 h-8 px-2.5 text-[11px] font-medium shrink-0"
          aria-label="Reset outcome filter"
        >
          <X className="w-3 h-3" aria-hidden="true" />
          <span>Reset</span>
        </Button>
      )}
    </div>
  );
});

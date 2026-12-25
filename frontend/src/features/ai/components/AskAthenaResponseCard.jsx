import React from "react";
import {
  AlertTriangle,
  Database,
  Lightbulb,
  Clock,
  Info,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import {
  formatGroundedFactValue,
  formatTimeWindow,
  getSourceLabel,
} from "../utils/askAthenaHelpers";

const PRIORITY_VARIANT = Object.freeze({
  high: "default",
  medium: "secondary",
  low: "outline",
});

export const AskAthenaResponseCard = ({ response }) => {
  if (!response) return null;

  const {
    summary,
    groundedFacts = [],
    suggestions = [],
    warnings = [],
    meta = {},
  } = response;

  const hasTruncation = Boolean(meta.truncated);
  const showContextIncomplete = hasTruncation || warnings.length > 0;

  return (
    <div className="space-y-3.5 text-left" data-slot="ask-athena-response">
      {/* 1. Backend Warnings / Incomplete Context */}
      {showContextIncomplete && (
        <section
          aria-label="Context incomplete"
          className="rounded-xl border border-warning/40 bg-warning/10 px-3.5 py-2.5 space-y-1.5"
        >
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
            <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0" />
            <span>Context incomplete</span>
          </div>
          {hasTruncation && warnings.length === 0 && (
            <p className="text-xs text-muted-foreground leading-relaxed">
              Some Athena records were truncated to fit context limits. Verify key totals in your workspace.
            </p>
          )}
          {warnings.length > 0 && (
            <ul className="space-y-1 text-xs text-muted-foreground leading-relaxed list-disc pl-4">
              {warnings.map((warning, idx) => (
                <li key={idx}>{warning}</li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* 2. Model Summary (explicitly unverified) */}
      <section
        aria-label="Assistant summary"
        className="rounded-xl border border-border/70 bg-card px-3.5 py-3 space-y-1.5"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11px] font-semibold text-muted-foreground uppercase tracking-wide">
            Summary
          </span>
          <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground">
            <Info className="h-3 w-3 shrink-0" />
            <span>AI-generated · not independently verified</span>
          </span>
        </div>
        <p className="text-xs sm:text-[13px] text-foreground leading-relaxed whitespace-pre-wrap">
          {summary}
        </p>
      </section>

      {/* 3. Backend-Grounded Structured Facts (NEVER renders answer.facts) */}
      <section
        aria-label="From your Athena data"
        className="rounded-xl border border-border/80 bg-secondary/35 px-3.5 py-3 space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5">
            <Database className="h-3.5 w-3.5 text-primary shrink-0" />
            <h4 className="text-[11px] font-semibold text-foreground uppercase tracking-wide">
              From your Athena data
            </h4>
          </div>
          {meta.productDate && (
            <span className="inline-flex items-center gap-1 text-[10px] text-muted-foreground tabular-nums">
              <Clock className="h-3 w-3 shrink-0" />
              <span>
                {meta.productDate}
                {meta.timezone ? ` (${meta.timezone})` : ""}
              </span>
            </span>
          )}
        </div>

        {groundedFacts.length === 0 ? (
          <p className="text-xs text-muted-foreground leading-relaxed">
            No specific Athena data records were cited for this answer. Treat the summary above as general guidance only.
          </p>
        ) : (
          <ul className="space-y-2">
            {groundedFacts.map((fact) => {
              const formattedValue = formatGroundedFactValue(fact);
              const sourceLabel = getSourceLabel(fact.source);
              const windowLabel = formatTimeWindow(fact.timeWindow);
              return (
                <li
                  key={fact.id}
                  className="rounded-lg border border-border/60 bg-background/80 px-3 py-2 space-y-1"
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-xs font-medium text-foreground leading-snug">
                      {fact.label}
                    </span>
                    <span className="text-xs font-semibold text-foreground tabular-nums text-right shrink-0 max-w-[55%]">
                      {formattedValue}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 flex-wrap text-[10px] text-muted-foreground">
                    <span>{sourceLabel}</span>
                    <span className="inline-flex items-center gap-1.5">
                      {windowLabel && <span className="tabular-nums">{windowLabel}</span>}
                      {fact.truncated && (
                        <Badge variant="outline" className="h-4 px-1.5 text-[9px]">
                          Partial
                        </Badge>
                      )}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* 4. Model Suggestions (distinct from factual records) */}
      {suggestions.length > 0 && (
        <section
          aria-label="Athena's suggestions"
          className="rounded-xl border border-border/70 bg-card px-3.5 py-3 space-y-2"
        >
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5">
              <Lightbulb className="h-3.5 w-3.5 text-primary shrink-0" />
              <h4 className="text-[11px] font-semibold text-foreground uppercase tracking-wide">
                Athena&apos;s suggestions
              </h4>
            </div>
            <span className="text-[10px] text-muted-foreground">Recommendations only</span>
          </div>

          <ul className="space-y-2">
            {suggestions.map((suggestion, idx) => (
              <li
                key={`${suggestion.title}-${idx}`}
                className="rounded-lg border border-border/50 bg-secondary/25 px-3 py-2 space-y-0.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-foreground">
                    {suggestion.title}
                  </span>
                  {suggestion.priority && (
                    <Badge
                      variant={PRIORITY_VARIANT[suggestion.priority] || "outline"}
                      className="h-4 px-1.5 text-[9px] capitalize shrink-0"
                    >
                      {suggestion.priority}
                    </Badge>
                  )}
                </div>
                <p className="text-[11px] text-muted-foreground leading-relaxed">
                  {suggestion.rationale}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};

export default AskAthenaResponseCard;

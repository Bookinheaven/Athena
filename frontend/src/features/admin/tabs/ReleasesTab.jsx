import React, { useMemo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GitCommitHorizontal,
  Info,
  Search,
  Tag,
  X,
} from "lucide-react";
import { APP_CONFIG } from "@/config/branding";
import { PROJECT_LINKS, RELEASE_MANIFEST } from "@/data/releaseManifest";
import { electronService } from "@/services/electronService";
import { Input } from "@/components/ui/input";

const RELEASE_FILTERS = [
  { id: "all", label: "All" },
  { id: "major", label: "Major" },
  { id: "minor", label: "Minor" },
  { id: "patch", label: "Patch" },
];

const SECTION_META = [
  { key: "added", label: "Added" },
  { key: "changed", label: "Changed" },
  { key: "improved", label: "Improved" },
  { key: "fixed", label: "Fixed" },
  { key: "security", label: "Security" },
  { key: "technical", label: "Technical Notes" },
  { key: "limitations", label: "Known Limitations" },
  { key: "upgradeNotes", label: "Upgrade & Deployment" },
];

const TYPE_BADGE_STYLES = {
  major: "bg-warning/10 text-warning border-warning/25",
  minor: "bg-info/10 text-info border-info/25",
  patch: "bg-secondary text-muted-foreground border-border/80",
};

function capitalize(str) {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : "";
}

function handleExternalLinkClick(event, url) {
  event.preventDefault();
  electronService.openExternal(url);
}

export function filterAdminReleases(releases, typeFilter, query) {
  const normalizedQuery = query.trim().toLowerCase();

  return releases.filter((entry) => {
    if (typeFilter !== "all" && entry.releaseType !== typeFilter) {
      return false;
    }

    if (!normalizedQuery) return true;

    const sectionValues = Object.values(entry.sections || {}).flat();
    const haystack = [
      entry.tag,
      entry.version,
      entry.date,
      entry.shortSha,
      entry.commitSha,
      entry.summary,
      entry.branchNote,
      ...(entry.highlights || []),
      ...sectionValues,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return haystack.includes(normalizedQuery);
  });
}

export function ReleasesTab({
  appConfig = APP_CONFIG,
  releases = RELEASE_MANIFEST,
  projectLinks = PROJECT_LINKS,
}) {
  const defaultExpanded = useMemo(() => {
    const candidate = releases.find((r) => r.isCurrentCandidate);
    return candidate ? new Set([candidate.tag]) : new Set();
  }, [releases]);

  const [typeFilter, setTypeFilter] = useState("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedTags, setExpandedTags] = useState(defaultExpanded);

  const countsByType = useMemo(() => {
    return releases.reduce(
      (acc, entry) => {
        acc.all += 1;
        if (entry.releaseType in acc) {
          acc[entry.releaseType] += 1;
        }
        return acc;
      },
      { all: 0, major: 0, minor: 0, patch: 0 }
    );
  }, [releases]);

  const filteredReleases = useMemo(
    () => filterAdminReleases(releases, typeFilter, searchQuery),
    [releases, typeFilter, searchQuery]
  );

  const allFilteredExpanded =
    filteredReleases.length > 0 &&
    filteredReleases.every((entry) => expandedTags.has(entry.tag));

  const toggleRelease = (tag) => {
    setExpandedTags((prev) => {
      const next = new Set(prev);
      if (next.has(tag)) {
        next.delete(tag);
      } else {
        next.add(tag);
      }
      return next;
    });
  };

  const handleToggleAllFiltered = () => {
    setExpandedTags((prev) => {
      const next = new Set(prev);
      if (allFilteredExpanded) {
        filteredReleases.forEach((entry) => next.delete(entry.tag));
      } else {
        filteredReleases.forEach((entry) => next.add(entry.tag));
      }
      return next;
    });
  };

  const handleClearFilters = () => {
    setTypeFilter("all");
    setSearchQuery("");
  };

  return (
    <div className="w-full space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">
            Release History &amp; Build Info
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-0.5">
            Complete engineering changelog, commit evidence, and upgrade notes for {appConfig.name}.
          </p>
        </div>

        {filteredReleases.length > 0 && (
          <button
            type="button"
            onClick={handleToggleAllFiltered}
            className="self-start sm:self-auto text-xs font-medium text-muted-foreground hover:text-foreground px-2.5 py-1.5 rounded-lg border border-border/70 bg-card hover:bg-secondary/60 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {allFilteredExpanded ? "Collapse all" : "Expand all"}
          </button>
        )}
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-border/70 bg-card p-4">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Tag className="size-3.5 text-primary" />
            <span>Current version</span>
          </div>
          <p className="text-lg font-bold text-foreground tabular-nums mt-1.5">
            {appConfig.version}
          </p>
          <p className="text-[11px] text-warning mt-0.5">Release candidate · Unpublished</p>
        </div>
        <div className="rounded-xl border border-border/70 bg-card p-4">
          <p className="text-xs text-muted-foreground">Total milestones</p>
          <p className="text-lg font-bold text-foreground tabular-nums mt-1.5">
            {countsByType.all}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Reconstructed from Git history
          </p>
        </div>
        <div className="rounded-xl border border-border/70 bg-card p-4">
          <p className="text-xs text-muted-foreground">Major / Minor / Patch</p>
          <p className="text-lg font-bold text-foreground tabular-nums mt-1.5">
            {countsByType.major} / {countsByType.minor} / {countsByType.patch}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5">
            Semantic version breakdown
          </p>
        </div>
        <div className="rounded-xl border border-border/70 bg-card p-4">
          <p className="text-xs text-muted-foreground">Publisher</p>
          <p className="text-sm font-semibold text-foreground mt-2 truncate">
            {appConfig.company}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5 truncate">
            Local manifest · No runtime API
          </p>
        </div>
      </div>

      {/* Transparency banner */}
      <div
        role="note"
        className="flex items-start gap-2.5 rounded-xl border border-info/25 bg-info/10 px-4 py-3 text-xs text-foreground/90 leading-relaxed"
      >
        <Info aria-hidden="true" className="h-4 w-4 text-info shrink-0 mt-0.5" />
        <p>
          All entries below are{" "}
          <strong className="font-semibold text-foreground">
            reconstructed historical milestones
          </strong>{" "}
          derived from Git history, pull requests, and architectural boundaries.{" "}
          <span className="font-medium tabular-nums">{appConfig.version}</span> is the
          current release candidate pending merge to <code className="font-mono">main</code> and
          final tagging.
        </p>
      </div>

      {/* Reference docs links */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        {projectLinks.map((link) => (
          <a
            key={link.id}
            href={link.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => handleExternalLinkClick(event, link.url)}
            className="group flex items-start justify-between gap-2.5 rounded-xl border border-border/70 bg-card px-3.5 py-2.5 hover:border-border hover:bg-secondary/40 motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="min-w-0">
              <span className="block text-xs font-medium text-foreground group-hover:text-primary motion-safe:transition-colors">
                {link.label}
              </span>
              <span className="block text-[11px] text-muted-foreground mt-0.5 truncate">
                {link.description}
              </span>
            </span>
            <ExternalLink
              aria-hidden="true"
              className="h-3.5 w-3.5 text-muted-foreground group-hover:text-foreground shrink-0 mt-0.5"
            />
          </a>
        ))}
      </div>

      {/* Filter pills & search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div
          role="group"
          aria-label="Filter releases by type"
          className="flex flex-wrap items-center gap-1.5"
        >
          {RELEASE_FILTERS.map((item) => {
            const isSelected = typeFilter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => setTypeFilter(item.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs border motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  isSelected
                    ? "bg-secondary text-foreground border-border font-semibold"
                    : "bg-card text-muted-foreground border-border/60 hover:text-foreground hover:bg-secondary/50 font-medium"
                }`}
              >
                <span>{item.label}</span>
                <span className="text-[11px] tabular-nums text-muted-foreground">
                  {countsByType[item.id]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            aria-hidden="true"
            className="pointer-events-none h-3.5 w-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2"
          />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search versions, commits, or notes..."
            aria-label="Search release history"
            className="h-8 pl-8 pr-8 text-xs bg-card border-border/70"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="Clear release search"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-muted-foreground hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Release list */}
      {filteredReleases.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border/80 bg-card/50 px-6 py-10 text-center space-y-2.5">
          <p className="text-sm font-medium text-foreground">No matching milestones</p>
          <p className="text-xs text-muted-foreground">
            Try clearing the search query or selecting a different release type.
          </p>
          <button
            type="button"
            onClick={handleClearFilters}
            className="mt-1 inline-flex items-center px-3 py-1.5 rounded-lg text-xs font-medium bg-secondary text-foreground border border-border hover:bg-secondary/80 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Clear filters
          </button>
        </div>
      ) : (
        <div className="space-y-3" data-testid="admin-release-list">
          {filteredReleases.map((entry) => {
            const isExpanded = expandedTags.has(entry.tag);
            const detailId = `admin-release-detail-${entry.tag.replace(/[^a-zA-Z0-9-]/g, "-")}`;
            const populatedSections = SECTION_META.filter(
              (meta) =>
                Array.isArray(entry.sections?.[meta.key]) &&
                entry.sections[meta.key].length > 0
            );

            return (
              <article
                key={entry.tag}
                data-release-tag={entry.tag}
                className={`rounded-2xl border motion-safe:transition-colors overflow-hidden ${
                  entry.isCurrentCandidate
                    ? "border-primary/40 bg-secondary/20"
                    : "border-border/70 bg-card"
                }`}
              >
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  aria-controls={detailId}
                  onClick={() => toggleRelease(entry.tag)}
                  className="w-full text-left px-4 sm:px-5 py-4 hover:bg-secondary/30 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground tabular-nums tracking-tight">
                          {entry.tag}
                        </span>
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-medium ${
                            TYPE_BADGE_STYLES[entry.releaseType] || TYPE_BADGE_STYLES.patch
                          }`}
                        >
                          {capitalize(entry.releaseType)}
                        </span>
                        {entry.isCurrentCandidate ? (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-primary/30 bg-primary/10 text-primary text-[11px] font-medium">
                            Current candidate · Unpublished
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-border/70 bg-secondary/60 text-muted-foreground text-[11px] font-medium">
                            Reconstructed milestone
                          </span>
                        )}
                        {entry.confidence === "medium" && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-md border border-border/70 bg-muted/60 text-muted-foreground text-[11px] font-medium">
                            Medium confidence
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
                        <time dateTime={entry.date} className="tabular-nums">
                          {entry.date}
                        </time>
                        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
                          <GitCommitHorizontal aria-hidden="true" className="h-3.5 w-3.5" />
                          {entry.shortSha}
                        </span>
                        {entry.branchNote && <span>{entry.branchNote}</span>}
                      </div>

                      <p className="text-xs sm:text-[13px] text-foreground/90 leading-relaxed max-w-3xl">
                        {entry.summary}
                      </p>
                    </div>

                    <span
                      aria-hidden="true"
                      className="mt-0.5 h-7 w-7 rounded-lg flex items-center justify-center text-muted-foreground shrink-0"
                    >
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                    </span>
                  </div>
                </button>

                {isExpanded && (
                  <div
                    id={detailId}
                    className="border-t border-border/60 bg-background/40 px-4 sm:px-5 py-4 space-y-4"
                  >
                    {entry.highlights?.length > 0 && (
                      <div className="space-y-1.5">
                        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Highlights
                        </h3>
                        <ul className="space-y-1 text-xs text-foreground/90 leading-relaxed">
                          {entry.highlights.map((highlight, idx) => (
                            <li key={idx} className="flex items-start gap-2">
                              <span
                                aria-hidden="true"
                                className="mt-1.5 h-1.5 w-1.5 rounded-full bg-primary/70 shrink-0"
                              />
                              <span>{highlight}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {populatedSections.length > 0 && (
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2 border-t border-border/50">
                        {populatedSections.map((meta) => (
                          <div key={meta.key} className="space-y-1.5">
                            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                              {meta.label}
                            </h3>
                            <ul className="space-y-1 text-xs text-muted-foreground leading-relaxed">
                              {entry.sections[meta.key].map((item, idx) => (
                                <li key={idx} className="flex items-start gap-2">
                                  <span
                                    aria-hidden="true"
                                    className="mt-1.5 h-1 w-1 rounded-full bg-muted-foreground/60 shrink-0"
                                  />
                                  <span>{item}</span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="pt-3 border-t border-border/50 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] text-muted-foreground">
                      <span>
                        Classification:{" "}
                        <span className="text-foreground/85 font-medium">
                          {entry.classificationLabel}
                        </span>
                      </span>
                      <span>
                        Commit:{" "}
                        <span className="font-mono text-foreground/85">
                          {entry.commitSha}
                        </span>
                      </span>
                      <span>
                        Range:{" "}
                        <span className="font-mono text-foreground/85">
                          {entry.commitRange}
                        </span>
                      </span>
                      <span>
                        Confidence:{" "}
                        <span className="text-foreground/85 font-medium capitalize">
                          {entry.confidence}
                        </span>
                      </span>
                      <span>
                        Status:{" "}
                        <span className="text-foreground/85 font-medium">
                          {entry.isCurrentCandidate
                            ? "Not yet tagged or published"
                            : "Retrospective milestone (untagged)"}
                        </span>
                      </span>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default ReleasesTab;

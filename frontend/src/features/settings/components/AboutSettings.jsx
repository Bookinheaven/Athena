import React, { useState } from "react";
import { ChevronDown, ExternalLink } from "lucide-react";
import { APP_CONFIG } from "@/config/branding";
import { RELEASE_MANIFEST, USER_PROJECT_LINKS } from "@/data/releaseManifest";
import { electronService } from "@/services/electronService";

const INITIAL_VISIBLE_RELEASES = 4;

function handleExternalLinkClick(event, url) {
  event.preventDefault();
  electronService.openExternal(url);
}

export const AboutSettings = ({
  appConfig = APP_CONFIG,
  releases = RELEASE_MANIFEST,
  projectLinks = USER_PROJECT_LINKS,
}) => {
  const [showAll, setShowAll] = useState(false);

  const visibleReleases = showAll
    ? releases
    : releases.slice(0, INITIAL_VISIBLE_RELEASES);
  const hiddenCount = Math.max(0, releases.length - INITIAL_VISIBLE_RELEASES);

  return (
    <div className="space-y-6">
      {/* App Identity Card */}
      <section
        aria-labelledby="about-heading"
        className="rounded-2xl border border-border/70 bg-card p-5 sm:p-6 space-y-4"
      >
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              aria-hidden="true"
              className="w-11 h-11 rounded-xl bg-primary text-primary-foreground font-bold text-lg flex items-center justify-center shrink-0"
            >
              {appConfig.logoLetter}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2
                  id="about-heading"
                  className="text-base font-semibold text-foreground tracking-tight"
                >
                  {appConfig.name}
                </h2>
                <span
                  data-testid="app-version"
                  className="inline-flex items-center px-2 py-0.5 rounded-md bg-secondary text-foreground border border-border/80 text-[11px] font-medium tabular-nums"
                >
                  {appConfig.version}
                </span>
              </div>
              {appConfig.tagline && (
                <p className="text-xs text-muted-foreground mt-0.5">
                  {appConfig.tagline}
                </p>
              )}
            </div>
          </div>

          {projectLinks.length > 0 && (
            <div className="flex items-center gap-2 shrink-0">
              {projectLinks.map((link) => (
                <a
                  key={link.id}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => handleExternalLinkClick(event, link.url)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-border/70 bg-secondary/40 hover:bg-secondary text-xs font-medium text-foreground motion-safe:transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <span>{link.label}</span>
                  <ExternalLink aria-hidden="true" className="h-3 w-3 text-muted-foreground" />
                </a>
              ))}
            </div>
          )}
        </div>

        <p className="text-sm text-muted-foreground leading-relaxed max-w-2xl">
          {appConfig.description}
        </p>

        <p className="text-[11px] text-muted-foreground/80 pt-3 border-t border-border/50">
          © {appConfig.year} {appConfig.company}
        </p>
      </section>

      {/* What's New */}
      <section aria-labelledby="whats-new-heading" className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h3
            id="whats-new-heading"
            className="text-sm font-semibold text-foreground tracking-tight"
          >
            What&apos;s New
          </h3>
          <span className="text-[11px] text-muted-foreground tabular-nums">
            {appConfig.version}
          </span>
        </div>

        <div
          className="rounded-2xl border border-border/70 bg-card divide-y divide-border/60 overflow-hidden"
          data-testid="whats-new-list"
        >
          {visibleReleases.map((entry) => {
            const summary = entry.userSummary || entry.summary;
            const highlights = entry.userHighlights || entry.highlights || [];

            return (
              <article
                key={entry.tag}
                data-release-tag={entry.tag}
                className="px-5 py-4 space-y-2"
              >
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-foreground tabular-nums">
                      {entry.tag}
                    </span>
                    {entry.isCurrentCandidate && (
                      <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-primary/10 text-primary text-[10px] font-medium">
                        Preview
                      </span>
                    )}
                  </div>
                  <time
                    dateTime={entry.date}
                    className="text-[11px] text-muted-foreground tabular-nums"
                  >
                    {entry.date}
                  </time>
                </div>

                <p className="text-xs sm:text-[13px] text-foreground/90 leading-relaxed">
                  {summary}
                </p>

                {highlights.length > 0 && (
                  <ul className="space-y-1 text-xs text-muted-foreground pt-0.5">
                    {highlights.map((item, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <span
                          aria-hidden="true"
                          className="mt-1.5 h-1 w-1 rounded-full bg-muted-foreground/60 shrink-0"
                        />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            );
          })}
        </div>

        {hiddenCount > 0 && (
          <button
            type="button"
            aria-expanded={showAll}
            onClick={() => setShowAll((prev) => !prev)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground px-2 py-1 rounded-md hover:bg-secondary/50 motion-safe:transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span>
              {showAll
                ? "Show less"
                : `Show ${hiddenCount} earlier ${hiddenCount === 1 ? "update" : "updates"}`}
            </span>
            <ChevronDown
              aria-hidden="true"
              className={`h-3.5 w-3.5 motion-safe:transition-transform ${
                showAll ? "rotate-180" : ""
              }`}
            />
          </button>
        )}
      </section>
    </div>
  );
};

export default AboutSettings;

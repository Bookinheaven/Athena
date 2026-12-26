import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToString } from "react-dom/server";
import {
  PROJECT_LINKS,
  USER_PROJECT_LINKS,
  RELEASE_MANIFEST,
  EXPECTED_VERSIONS,
  getLatestRelease,
  validateReleaseManifest,
} from "@/data/releaseManifest.js";
import { APP_CONFIG } from "@/config/branding.js";
import { AboutSettings } from "../components/AboutSettings.jsx";
import {
  ReleasesTab,
  filterAdminReleases,
} from "@/features/admin/tabs/ReleasesTab.jsx";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../../../../..");
const RELEASES_DIR = path.join(REPO_ROOT, "docs/releases");
const VERSION_HISTORY_PATH = path.join(RELEASES_DIR, "VERSION_HISTORY.md");

function parseVersionHistoryTable(markdown) {
  const rows = [];
  const rowRegex =
    /^\|\s*\*\*`(v\d+\.\d+\.\d+)`\*\*\s*\|\s*`([0-9a-f]{40})`\s*\(`[0-9a-f]{7}`\)\s*\|\s*`(\d{4}-\d{2}-\d{2})`\s*\|\s*(?:`(v\d+\.\d+\.\d+)`|—)\s*\|[^|]+\|[^|]+\|[^|]+\|\s*(High|Medium|Low)\s*\|/gm;

  let match;
  while ((match = rowRegex.exec(markdown)) !== null) {
    rows.push({
      tag: match[1],
      commitSha: match[2],
      date: match[3],
      previousVersion: match[4] || null,
      confidence: match[5].toLowerCase(),
    });
  }
  return rows;
}

describe("Release Manifest Consistency", () => {
  it("passes structural validation with all 11 reconstructed milestones", () => {
    const result = validateReleaseManifest(RELEASE_MANIFEST, EXPECTED_VERSIONS);
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(RELEASE_MANIFEST).toHaveLength(11);
  });

  it("includes concise user-facing summaries and highlights for every milestone", () => {
    for (const entry of RELEASE_MANIFEST) {
      expect(typeof entry.userSummary).toBe("string");
      expect(entry.userSummary.trim().length).toBeGreaterThan(0);
      expect(Array.isArray(entry.userHighlights)).toBe(true);
      expect(entry.userHighlights.length).toBeGreaterThan(0);
    }
  });

  it("matches docs/releases/VERSION_HISTORY.md versions, commit SHAs, dates, and confidence", () => {
    const markdown = fs.readFileSync(VERSION_HISTORY_PATH, "utf8");
    const docRows = parseVersionHistoryTable(markdown);

    expect(docRows).toHaveLength(11);
    expect(docRows.map((r) => r.tag).reverse()).toEqual(
      RELEASE_MANIFEST.map((r) => r.tag)
    );

    const manifestByTag = new Map(RELEASE_MANIFEST.map((r) => [r.tag, r]));
    for (const row of docRows) {
      const entry = manifestByTag.get(row.tag);
      expect(entry, `Missing manifest entry for ${row.tag}`).toBeDefined();
      expect(entry.commitSha).toBe(row.commitSha);
      expect(entry.shortSha).toBe(row.commitSha.slice(0, 7));
      expect(entry.date).toBe(row.date);
      expect(entry.previousVersion).toBe(row.previousVersion);
      expect(entry.confidence).toBe(row.confidence);
    }
  });

  it("has a matching release notes markdown file for every manifest entry", () => {
    for (const entry of RELEASE_MANIFEST) {
      const notePath = path.join(RELEASES_DIR, `${entry.tag}.md`);
      expect(fs.existsSync(notePath), `Missing release note file: ${notePath}`).toBe(true);

      const content = fs.readFileSync(notePath, "utf8");
      expect(content).toContain(`# Athena ${entry.tag}`);
      expect(content).toContain(entry.date);
      expect(content).toContain(entry.shortSha);
    }
  });

  it("aligns latest candidate with canonical APP_CONFIG version and avoids invented release URLs", () => {
    const latest = getLatestRelease();
    expect(latest).not.toBeNull();
    expect(latest.tag).toBe(APP_CONFIG.version);
    expect(latest.isCurrentCandidate).toBe(true);
    expect(latest.published).toBe(false);

    const otherCandidates = RELEASE_MANIFEST.slice(1).filter((r) => r.isCurrentCandidate);
    expect(otherCandidates).toHaveLength(0);

    for (const link of [...PROJECT_LINKS, ...USER_PROJECT_LINKS]) {
      expect(link.url.startsWith("https://github.com/Bookinheaven/Athena")).toBe(true);
      expect(link.url).not.toContain("/releases/tag/");
    }

    expect(JSON.stringify(RELEASE_MANIFEST)).not.toContain("/releases/tag/");
  });

  it("detects missing versions, duplicate entries, wrong dates, and invented URLs", () => {
    const missing = RELEASE_MANIFEST.slice(1);
    const missingRes = validateReleaseManifest(missing, EXPECTED_VERSIONS);
    expect(missingRes.valid).toBe(false);
    expect(missingRes.errors.some((e) => e.includes("Missing expected version: v2.1.1"))).toBe(
      true
    );

    const dup = [RELEASE_MANIFEST[0], ...RELEASE_MANIFEST];
    const dupRes = validateReleaseManifest(dup, EXPECTED_VERSIONS);
    expect(dupRes.valid).toBe(false);
    expect(dupRes.errors.some((e) => e.includes("Duplicate tag detected: v2.1.1"))).toBe(true);

    const badDate = RELEASE_MANIFEST.map((entry, idx) =>
      idx === 0 ? { ...entry, date: "2026/12/21" } : entry
    );
    const badDateRes = validateReleaseManifest(badDate, EXPECTED_VERSIONS);
    expect(badDateRes.valid).toBe(false);
    expect(badDateRes.errors.some((e) => e.includes("Invalid ISO date for v2.1.1"))).toBe(true);

    const swapped = [RELEASE_MANIFEST[10], ...RELEASE_MANIFEST.slice(1, 10), RELEASE_MANIFEST[0]];
    const swappedRes = validateReleaseManifest(swapped, EXPECTED_VERSIONS);
    expect(swappedRes.valid).toBe(false);
    expect(swappedRes.errors.some((e) => e.includes("Out-of-order dates"))).toBe(true);

    const fabricated = RELEASE_MANIFEST.map((entry, idx) =>
      idx === 1
        ? {
            ...entry,
            published: true,
            summary: `${entry.summary} https://github.com/Bookinheaven/Athena/releases/tag/v2.1.0`,
          }
        : entry
    );
    const fabricatedRes = validateReleaseManifest(fabricated, EXPECTED_VERSIONS);
    expect(fabricatedRes.valid).toBe(false);
    expect(fabricatedRes.errors.some((e) => e.includes("must not be marked published"))).toBe(true);
    expect(fabricatedRes.errors.some((e) => e.includes("invented GitHub release URL"))).toBe(true);
  });
});

describe("User-Facing AboutSettings UI", () => {
  it("renders dynamic branding version without hardcoding the app version in source", () => {
    const componentPath = path.resolve(__dirname, "../components/AboutSettings.jsx");
    const source = fs.readFileSync(componentPath, "utf8");
    expect(source).not.toContain("2.1.1");

    const html = renderToString(
      React.createElement(AboutSettings, {
        appConfig: {
          ...APP_CONFIG,
          name: "Athena Custom",
          logoLetter: "A",
          version: "v9.9.9-preview",
          description: "Custom workspace description.",
        },
      })
    );

    expect(html).toContain("Athena Custom");
    expect(html).toContain("v9.9.9-preview");
    expect(html).toContain("Custom workspace description.");
    expect(html).not.toContain('data-testid="app-version">v2.1.1');
  });

  it("stays minimal and excludes internal engineering metadata", () => {
    const html = renderToString(React.createElement(AboutSettings));

    // Shows latest 4 user-facing updates and a toggle for the remaining 7
    expect(html).toContain("What&#x27;s New");
    expect(html).toContain('data-release-tag="v2.1.1"');
    expect(html).toContain('data-release-tag="v2.1.0"');
    expect(html).toContain('data-release-tag="v2.0.0"');
    expect(html).toContain('data-release-tag="v1.1.0"');
    expect(html).not.toContain('data-release-tag="v0.1.0"');
    expect(html).toContain("Show 7 earlier updates");

    // Clean user links only
    for (const link of USER_PROJECT_LINKS) {
      expect(html).toContain(`href="${link.url}"`);
    }

    // No internal dev jargon or commit SHAs exposed to regular users
    expect(html).not.toContain("1886459");
    expect(html).not.toContain("6f7fac0");
    expect(html).not.toContain("VERSION_HISTORY.md");
    expect(html).not.toContain("reconstructed historical milestone");
    expect(html).not.toContain("Medium confidence");
    expect(html).not.toContain("0010_user_workspace_layouts");
  });
});

describe("Admin ReleasesTab UI", () => {
  it("renders all 11 milestones, commit metadata, and accessible accordion controls", () => {
    const html = renderToString(React.createElement(ReleasesTab));

    for (const tag of EXPECTED_VERSIONS) {
      expect(html).toContain(`data-release-tag="${tag}"`);
    }

    expect(html).toContain("Current candidate · Unpublished");
    expect(html).toContain("reconstructed historical milestones");
    expect(html).toContain("Medium confidence");
    expect(html).toContain("1886459");

    // Current candidate expanded by default with matching aria-controls target id
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('aria-controls="admin-release-detail-v2-1-1"');
    expect(html).toContain('id="admin-release-detail-v2-1-1"');

    // Older entries collapsed by default
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="admin-release-detail-v0-1-0"');

    for (const link of PROJECT_LINKS) {
      expect(html).toContain(`href="${link.url}"`);
    }
    expect(html).not.toContain("/releases/tag/");
  });

  it("filters admin releases accurately by SemVer type and search query", () => {
    const majors = filterAdminReleases(RELEASE_MANIFEST, "major", "");
    expect(majors.map((r) => r.tag)).toEqual(["v2.0.0", "v1.0.0"]);

    const patches = filterAdminReleases(RELEASE_MANIFEST, "patch", "");
    expect(patches.map((r) => r.tag)).toEqual(["v2.1.1", "v0.4.1"]);

    const minors = filterAdminReleases(RELEASE_MANIFEST, "minor", "");
    expect(minors).toHaveLength(7);

    const byCommit = filterAdminReleases(
      RELEASE_MANIFEST,
      "all",
      "6f7fac06c4030464f67d5896e20364125a432d39"
    );
    expect(byCommit.map((r) => r.tag)).toEqual(["v2.1.0"]);

    const byShortSha = filterAdminReleases(RELEASE_MANIFEST, "all", "1886459");
    expect(byShortSha.map((r) => r.tag)).toEqual(["v2.1.1"]);

    const byContent = filterAdminReleases(RELEASE_MANIFEST, "all", "brevo");
    expect(byContent.map((r) => r.tag)).toEqual(["v0.4.1"]);

    const noMatch = filterAdminReleases(RELEASE_MANIFEST, "major", "nonexistent-feature-xyz");
    expect(noMatch).toEqual([]);
  });
});

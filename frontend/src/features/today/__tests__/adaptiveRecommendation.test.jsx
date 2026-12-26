import { describe, it, expect, vi, beforeEach } from "vitest";
import React from "react";
import { renderToString } from "react-dom/server";
import streakService from "../../../../services/streakService.js";
import DailyProgress, {
  runAdaptiveAction,
  shouldDisplayAdaptiveRecommendation,
} from "../components/DailyProgress.jsx";
import { shouldEnsureAdaptiveToday } from "../hooks/useTodayData.js";

describe("Phase 4E.4 — Adaptive Recommendation UI & Service Telemetry", () => {
  const sampleRec = {
    status: "recommended",
    direction: "increase",
    currentTargetMinutes: 25,
    proposedTargetMinutes: 30,
    adaptiveTargetEnabled: true,
    recommendationId: "11111111-1111-4111-8111-111111111111",
    recommendationStatus: "generated",
    summary: "Your recent focus pattern supports a 30-minute target",
    explanation: "Based on 6 successful days out of 6 active days (median 40m).",
    badgeText: "+5m Recommendation",
    evidence: {
      targetProductDate: "2026-12-04",
      minTargetMinutes: 20,
      maxTargetMinutes: 90,
      medianFocusMinutes: 40,
    },
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("wires streakService endpoints to server-owned recommendation telemetry APIs", async () => {
    const requestSpy = vi.spyOn(streakService, "request").mockResolvedValue({ success: true });

    await streakService.ensureAdaptiveRecommendation();
    expect(requestSpy).toHaveBeenCalledWith("/streak/adaptive-target", { method: "POST" });

    await streakService.markRecommendationPresented("rec-123");
    expect(requestSpy).toHaveBeenCalledWith("/streak/adaptive-target/rec-123/present", {
      method: "POST",
    });

    await streakService.decideRecommendation("rec-123", "accepted", 35);
    expect(requestSpy).toHaveBeenCalledWith("/streak/adaptive-target/rec-123/decision", {
      method: "POST",
      body: { decision: "accepted", targetMinutes: 35 },
    });

    await streakService.decideRecommendation("rec-123", "dismissed");
    expect(requestSpy).toHaveBeenCalledWith("/streak/adaptive-target/rec-123/decision", {
      method: "POST",
      body: { decision: "dismissed" },
    });

    await streakService.getAdaptiveHistory({ days: 14, includeShadow: true });
    expect(requestSpy).toHaveBeenCalledWith(
      "/streak/adaptive-target/history?days=14&includeShadow=true",
      { method: "GET" }
    );
  });

  it("renders DailyProgress callout only for open opted-in recommendations", () => {
    const activeHtml = renderToString(
      <DailyProgress
        focusMinutes={20}
        targetMinutes={25}
        progressPercent={80}
        remainingMinutes={5}
        adaptiveTarget={sampleRec}
        adaptiveTargetEnabled={true}
      />
    );
    expect(activeHtml).toContain("30-minute target");
    expect(activeHtml).toContain("Accept 30m");
    expect(activeHtml).toContain("Dismiss");

    const disabledHtml = renderToString(
      <DailyProgress
        focusMinutes={20}
        targetMinutes={25}
        progressPercent={80}
        remainingMinutes={5}
        adaptiveTarget={{ ...sampleRec, adaptiveTargetEnabled: false, status: "disabled" }}
        adaptiveTargetEnabled={false}
      />
    );
    expect(disabledHtml).not.toContain("Accept 30m");
  });

  it("suppresses resolved, dismissed, settled, and cooldown states cleanly on refresh / new device", () => {
    expect(
      shouldDisplayAdaptiveRecommendation({
        adaptiveEnabled: true,
        adaptiveTarget: sampleRec,
        targetMinutes: 25,
      })
    ).toBe(true);

    for (const terminalStatus of ["accepted", "rejected", "dismissed", "superseded", "expired"]) {
      expect(
        shouldDisplayAdaptiveRecommendation({
          adaptiveEnabled: true,
          adaptiveTarget: { ...sampleRec, recommendationStatus: terminalStatus },
          targetMinutes: 25,
        })
      ).toBe(false);
    }

    // Simulated refresh after dismissal -> server returns status: 'settled' or 'cooldown'
    for (const serverState of ["settled", "cooldown", "disabled", "stable"]) {
      const refreshedHtml = renderToString(
        <DailyProgress
          focusMinutes={20}
          targetMinutes={25}
          progressPercent={80}
          remainingMinutes={5}
          adaptiveTarget={{ ...sampleRec, status: serverState, direction: "none" }}
          adaptiveTargetEnabled={serverState !== "disabled"}
        />
      );
      expect(refreshedHtml).not.toContain("Accept 30m");
      expect(refreshedHtml).not.toContain("Dismiss");
    }
  });

  it("preserves recommendation callout and surfaces error when acceptance or dismissal fails", async () => {
    const failingApply = vi.fn().mockResolvedValue({
      ok: false,
      error: "Daily focus target cannot be modified during an active Focus session.",
    });
    const applyOutcome = await runAdaptiveAction(failingApply, 30, sampleRec.recommendationId);
    expect(applyOutcome.ok).toBe(false);
    expect(applyOutcome.error).toContain("active Focus session");

    const throwingDismiss = vi.fn().mockRejectedValue(new Error("Network offline"));
    const dismissOutcome = await runAdaptiveAction(throwingDismiss, sampleRec.recommendationId);
    expect(dismissOutcome.ok).toBe(false);
    expect(dismissOutcome.error).toBe("Network offline");

    const okAccept = vi.fn().mockResolvedValue({ ok: true });
    const acceptOutcome = await runAdaptiveAction(okAccept, 30, sampleRec.recommendationId);
    expect(acceptOutcome.ok).toBe(true);
    expect(okAccept).toHaveBeenCalledWith(30, sampleRec.recommendationId);
  });

  it("triggers server ensure for unevaluated eligible shadow days (stable, cooldown, recommended) and skips redundant/disabled/insufficient calls", () => {
    // Recommended day without persisted recommendationId -> must ensure
    expect(
      shouldEnsureAdaptiveToday({
        adaptiveTargetEnabled: true,
        adaptiveTarget: {
          status: "recommended",
          recommendationId: null,
          shadowEligibleToday: true,
          shadowEvaluatedToday: false,
        },
      })
    ).toBe(true);

    // Stable day where shadow evaluation has NOT yet been recorded today -> must ensure once
    expect(
      shouldEnsureAdaptiveToday({
        adaptiveTargetEnabled: true,
        adaptiveTarget: {
          status: "stable",
          recommendationId: null,
          shadowEligibleToday: true,
          shadowEvaluatedToday: false,
        },
      })
    ).toBe(true);

    // Cooldown day where shadow evaluation has NOT yet been recorded today -> must ensure once
    expect(
      shouldEnsureAdaptiveToday({
        adaptiveTargetEnabled: true,
        adaptiveTarget: {
          status: "cooldown",
          recommendationId: null,
          shadowEligibleToday: true,
          shadowEvaluatedToday: false,
        },
      })
    ).toBe(true);

    // Stable or cooldown day AFTER shadow evaluation is persisted in DB -> must NOT fire extra POST
    expect(
      shouldEnsureAdaptiveToday({
        adaptiveTargetEnabled: true,
        adaptiveTarget: {
          status: "stable",
          recommendationId: null,
          shadowEligibleToday: true,
          shadowEvaluatedToday: true,
        },
      })
    ).toBe(false);

    // Recommended day already persisted AND shadows evaluated -> must NOT fire extra POST
    expect(
      shouldEnsureAdaptiveToday({
        adaptiveTargetEnabled: true,
        adaptiveTarget: {
          status: "recommended",
          recommendationId: "rec-123",
          shadowEligibleToday: true,
          shadowEvaluatedToday: true,
        },
      })
    ).toBe(false);

    // Insufficient history (< 5 active days) -> must NOT fire POST
    expect(
      shouldEnsureAdaptiveToday({
        adaptiveTargetEnabled: true,
        adaptiveTarget: {
          status: "insufficient_data",
          recommendationId: null,
          shadowEligibleToday: false,
          shadowEvaluatedToday: false,
        },
      })
    ).toBe(false);

    // Disabled adaptive recommendations -> must NOT fire POST
    expect(
      shouldEnsureAdaptiveToday({
        adaptiveTargetEnabled: false,
        adaptiveTarget: {
          status: "disabled",
          adaptiveTargetEnabled: false,
          recommendationId: null,
          shadowEligibleToday: false,
          shadowEvaluatedToday: false,
        },
      })
    ).toBe(false);
  });
});

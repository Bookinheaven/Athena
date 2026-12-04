import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getStartOfDay } from "../utils/streakHelpers.js";

describe("streakHelpers.getStartOfDay", () => {
  it("normalizes an arbitrary timestamp to UTC start-of-day preserving legacy behavior", () => {
    const sample = new Date("2026-12-04T17:45:30.500Z");
    const start = getStartOfDay(sample);
    assert.ok(start instanceof Date);
    assert.equal(start.toISOString(), "2026-12-04T00:00:00.000Z");
  });
});

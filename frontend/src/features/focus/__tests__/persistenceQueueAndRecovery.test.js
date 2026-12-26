import { describe, it, expect, vi } from "vitest";
import { PersistenceQueue } from "../runtime/persistenceQueue.js";
import { transition, INITIAL_STATE } from "../runtime/focusReducer.js";
import { PHASES, EVENTS, EFFECTS } from "../runtime/constants.js";

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("Batch 1.1 — PersistenceQueue serialization & error propagation", () => {
  it("serializes concurrent flush() with in-flight _drain() and preserves complete when progress is active", async () => {
    const progressGate = deferred();
    const completeGate = deferred();
    let inFlight = 0;
    let maxConcurrent = 0;
    const calls = [];

    const saveFn = vi.fn(async (type, payload) => {
      inFlight += 1;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      calls.push({ type, payload });
      try {
        if (type === "progress") await progressGate.promise;
        if (type === "complete") await completeGate.promise;
      } finally {
        inFlight -= 1;
      }
    });

    const statuses = [];
    const queue = new PersistenceQueue(saveFn, (s) => statuses.push(s));

    queue.enqueue("progress", { duration: 60 });
    expect(saveFn).toHaveBeenCalledTimes(1);

    // Enqueue terminal complete + immediate flush while progress is still awaiting
    queue.enqueue("complete", { duration: 1500 });
    const flushPromise = queue.flush({ throwOnError: true });

    // Must NOT start complete concurrently while progress is in flight
    expect(saveFn).toHaveBeenCalledTimes(1);

    progressGate.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(saveFn).toHaveBeenCalledTimes(2);
    expect(calls.map((c) => c.type)).toEqual(["progress", "complete"]);

    completeGate.resolve();
    await flushPromise;

    expect(maxConcurrent).toBe(1);
    expect(statuses[0]).toBe("saving");
    expect(statuses[statuses.length - 1]).toBe("saved");
  });

  it("preserves 'error' status after max retries and rejects only when throwOnError is true", async () => {
    vi.useFakeTimers();
    const statuses = [];
    const saveFn = vi.fn(async () => {
      throw new Error("Network unreachable");
    });

    const queue = new PersistenceQueue(saveFn, (s) => statuses.push(s));
    queue.enqueue("complete", { duration: 1500 });

    const flushPromise = queue.flush({ throwOnError: true });
    // Attach rejection handler immediately so Vitest doesn't flag an unhandled rejection
    const caught = flushPromise.catch((err) => err);

    await vi.runAllTimersAsync();
    const err = await caught;
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toBe("Network unreachable");
    expect(saveFn).toHaveBeenCalledTimes(3);
    expect(statuses[statuses.length - 1]).toBe("error");

    vi.useRealTimers();
  });

  it("snapshots segments/pauseEvents on RESET and does not abandon an already COMPLETED session on STOP", () => {
    const runningState = {
      ...INITIAL_STATE,
      phase: PHASES.RUNNING,
      sessionId: "sess-1",
      backendCreated: true,
      segments: [{ type: "focus", totalDuration: 1500, duration: 300 }],
      pauseEvents: [{ id: "p_1", duration: 10 }],
      sessionStats: { ...INITIAL_STATE.sessionStats, pauseCount: 1 },
    };

    const resetResult = transition(runningState, { type: EVENTS.RESET });
    expect(resetResult.state.phase).toBe(PHASES.IDLE);
    expect(resetResult.effects).toContainEqual({
      type: EFFECTS.PATCH_ABANDON,
      payload: {
        sessionId: "sess-1",
        segments: runningState.segments,
        pauseEvents: runningState.pauseEvents,
        sessionStats: runningState.sessionStats,
      },
    });

    const completedState = {
      ...runningState,
      phase: PHASES.COMPLETED,
      completionType: "completed",
    };
    const stopAfterComplete = transition(completedState, { type: EVENTS.STOP });
    expect(stopAfterComplete.state.phase).toBe(PHASES.IDLE);
    expect(
      stopAfterComplete.effects.some((e) => e.type === EFFECTS.PATCH_ABANDON)
    ).toBe(false);
  });
});

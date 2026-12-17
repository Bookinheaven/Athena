function parseValidMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function clampSeconds(seconds, totalDuration) {
  const num = Number(seconds);
  if (!Number.isFinite(num)) return 0;
  const nonNegative = Math.max(0, Math.floor(num));
  const cap = Number(totalDuration);
  if (Number.isFinite(cap) && cap > 0) {
    return Math.min(nonNegative, Math.floor(cap));
  }
  return nonNegative;
}

/**
 * Find the most recent open pause event (no endTime yet).
 * Returns null if all pause events are closed, or an object describing validity.
 */
export function findOpenPauseEvent(pauseEvents) {
  if (!Array.isArray(pauseEvents) || pauseEvents.length === 0) return null;
  for (let i = pauseEvents.length - 1; i >= 0; i -= 1) {
    const pe = pauseEvents[i];
    if (pe && (pe.endTime === null || pe.endTime === undefined || pe.endTime === '')) {
      return {
        index: i,
        event: pe,
        startMs: parseValidMs(pe.startTime),
      };
    }
  }
  return null;
}

/**
 * Sum merged closed pause intervals overlapping [windowStartMs, windowEndMs].
 * Optionally merges recovery-induced closed gap intervals `[startMs, endMs]`
 * (tracked separately from user pauseEvents so recovery never inflates pauseCount).
 * Returns { pausedMs, valid } where valid=false indicates malformed pause data
 * that cannot be trusted for wall-clock subtraction.
 */
function computeMergedPauseMs(pauseEvents, windowStartMs, windowEndMs, recoveryClosedGaps = []) {
  const hasPauseEvents = Array.isArray(pauseEvents) && pauseEvents.length > 0;
  const hasRecoveryGaps = Array.isArray(recoveryClosedGaps) && recoveryClosedGaps.length > 0;
  if (!hasPauseEvents && !hasRecoveryGaps) {
    return { pausedMs: 0, valid: true };
  }

  const intervals = [];
  if (hasPauseEvents) {
    for (const pe of pauseEvents) {
      if (!pe) continue;
      const isOpen = pe.endTime === null || pe.endTime === undefined || pe.endTime === '';
      if (isOpen) continue;

      const pStartMs = parseValidMs(pe.startTime);
      let pEndMs = parseValidMs(pe.endTime);

      if (pStartMs === null) {
        return { pausedMs: 0, valid: false };
      }
      if (pEndMs === null || pEndMs < pStartMs) {
        const durSec = Number(pe.duration);
        if (Number.isFinite(durSec) && durSec >= 0) {
          pEndMs = pStartMs + Math.floor(durSec) * 1000;
        } else {
          return { pausedMs: 0, valid: false };
        }
      }

      const clampedStart = Math.max(windowStartMs, pStartMs);
      const clampedEnd = Math.min(windowEndMs, pEndMs);
      if (clampedEnd > clampedStart) {
        intervals.push([clampedStart, clampedEnd]);
      }
    }
  }

  if (hasRecoveryGaps) {
    for (const gap of recoveryClosedGaps) {
      if (!Array.isArray(gap) || gap.length < 2) continue;
      const gStartMs = parseValidMs(gap[0]);
      const gEndMs = parseValidMs(gap[1]);
      if (gStartMs === null || gEndMs === null || gEndMs <= gStartMs) continue;
      const clampedStart = Math.max(windowStartMs, gStartMs);
      const clampedEnd = Math.min(windowEndMs, gEndMs);
      if (clampedEnd > clampedStart) {
        intervals.push([clampedStart, clampedEnd]);
      }
    }
  }

  if (intervals.length === 0) {
    return { pausedMs: 0, valid: true };
  }

  intervals.sort((a, b) => a[0] - b[0]);
  let pausedMs = 0;
  let [curStart, curEnd] = intervals[0];
  for (let i = 1; i < intervals.length; i += 1) {
    const [nextStart, nextEnd] = intervals[i];
    if (nextStart <= curEnd) {
      curEnd = Math.max(curEnd, nextEnd);
    } else {
      pausedMs += curEnd - curStart;
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  pausedMs += curEnd - curStart;

  return { pausedMs, valid: true };
}

/**
 * Build the initial segment array for a new session.
 *
 * The algorithm mirrors the existing createSessionData() logic so that
 * visual behaviour is preserved.  All segments begin with no elapsed time.
 *
 * @param {number} totalFocusDuration  – Total planned session seconds
 * @param {number} breakDuration       – Break length in seconds
 * @param {number} maxBreaks           – Maximum number of breaks
 * @param {object} [options]
 * @param {boolean} [options.skipBreaks=false] – When true, omit all break segments
 * @returns {Segment[]}
 */
export function createSegments(totalFocusDuration, breakDuration, maxBreaks, options = {}) {
  const MIN_FOCUS_SEGMENT = 25 * 60; // 25 minutes minimum per focus block
  const effectiveMaxBreaks = options?.skipBreaks ? 0 : Math.max(0, maxBreaks ?? 0);

  // To fit k breaks, we need at least (k + 1) focus segments of MIN_FOCUS_SEGMENT:
  // (k + 1) * MIN_FOCUS_SEGMENT + k * breakDuration <= totalFocusDuration
  const possibleBreaks =
    effectiveMaxBreaks === 0 || totalFocusDuration < MIN_FOCUS_SEGMENT * 2 + breakDuration
      ? 0
      : Math.min(
          effectiveMaxBreaks,
          Math.floor((totalFocusDuration - MIN_FOCUS_SEGMENT) / (MIN_FOCUS_SEGMENT + breakDuration)),
        );

  const totalBreakTime    = possibleBreaks * breakDuration;
  const totalFocusTime    = totalFocusDuration - totalBreakTime;
  const focusSegDuration  = Math.floor(totalFocusTime / (possibleBreaks + 1));

  const segments = [];
  for (let i = 0; i < possibleBreaks + 1; i++) {
    segments.push(createSegment('focus', focusSegDuration));
    if (i < possibleBreaks) {
      segments.push(createSegment('break', breakDuration));
    }
  }
  return segments;
}

/**
 * Create a single blank segment object with the canonical shape.
 */
export function createSegment(type, totalDuration) {
  return {
    type,                    // 'focus' | 'break'
    totalDuration,           // planned seconds (immutable after creation)
    startedAt:     null,     // ISO string; set once on first start, NEVER cleared
    completedAt:   null,     // ISO string; set once when done
    elapsedAtPause: 0,       // seconds accumulated before the last pause
    duration:       0,       // seconds (mirrors elapsedAtPause; kept for backend compat)
  };
}

/**
 * Compute authoritative elapsed seconds for a segment from persisted timestamps.
 *
 * Assumptions & Formula:
 * - `segment.startedAt` is recorded once when the segment first starts and is never cleared.
 * - `pauseEvents` contains closed `{ startTime, endTime }` intervals and at most one
 *   open `{ startTime, endTime: null }` pause if the session is currently paused.
 * - Completed segments return their recorded elapsed duration when available (preserving
 *   skipped breaks and any partial completed segment durations), falling back to `totalDuration`
 *   only when a completed focus segment lacks a recorded positive duration.
 * - Running incomplete segments:
 *     elapsed = floor((nowMs - startMs - sumMergedClosedPausesMs) / 1000),
 *     floored by stored checkpoint duration and capped at `totalDuration`.
 * - Paused incomplete segments (open user pause or open recovery-induced pause):
 *     active window ends at the pause freeze timestamp so waiting time is never counted.
 * - Missing, non-finite, or future-skewed timestamps fall back safely to clamped stored duration.
 *
 * @param {Segment}  segment
 * @param {number}   [nowMs]         – override for testing; defaults to Date.now()
 * @param {object[]} [pauseEvents]   – session pause history
 * @param {object}   [recoveryPause] – optional { frozenAtMs, closedGaps } for recovery waits
 * @returns {number} elapsed seconds (capped at totalDuration)
 */
export function recoverElapsed(segment, nowMs = Date.now(), pauseEvents = [], recoveryPause = null) {
  if (!segment) return 0;

  const totalDuration = clampSeconds(segment.totalDuration ?? 0);
  const storedElapsed = clampSeconds(
    segment.elapsedAtPause ?? segment.duration ?? 0,
    totalDuration
  );

  // Completed segment: preserve actual recorded duration when present
  if (segment.completedAt) {
    if (segment.elapsedAtPause !== undefined) {
      return storedElapsed;
    }
    if (segment.duration !== undefined && (segment.type === 'break' || Number(segment.duration) > 0)) {
      return storedElapsed;
    }
    return totalDuration > 0 ? totalDuration : storedElapsed;
  }

  const safeNowMs = parseValidMs(nowMs) ?? Date.now();
  const startMs = parseValidMs(segment.startedAt);
  if (startMs === null || startMs > safeNowMs) {
    return storedElapsed;
  }

  const openPause = findOpenPauseEvent(pauseEvents);
  let effectiveEndMs = safeNowMs;

  if (openPause) {
    // Open pause without a valid start timestamp or predating this segment: do not extrapolate
    if (
      openPause.startMs === null ||
      openPause.startMs > safeNowMs ||
      openPause.startMs < startMs
    ) {
      return storedElapsed;
    }
    effectiveEndMs = Math.min(effectiveEndMs, openPause.startMs);
  }

  // Apply recovery-induced pause freeze (repeated reloads while paused after recovery)
  const recoveryFreezeMs = parseValidMs(recoveryPause?.frozenAtMs);
  if (recoveryFreezeMs !== null && recoveryFreezeMs >= startMs && recoveryFreezeMs <= safeNowMs) {
    effectiveEndMs = Math.min(effectiveEndMs, recoveryFreezeMs);
  }

  const { pausedMs, valid } = computeMergedPauseMs(
    pauseEvents,
    startMs,
    effectiveEndMs,
    recoveryPause?.closedGaps
  );
  if (!valid) {
    return storedElapsed;
  }

  const activeMs = Math.max(0, effectiveEndMs - startMs - pausedMs);
  const recoveredFromClock = Math.floor(activeMs / 1000);

  return clampSeconds(Math.max(storedElapsed, recoveredFromClock), totalDuration);
}

/**
 * Normalise segments coming from the backend and recover elapsed progress for
 * running/paused incomplete segments from `startedAt` + `pauseEvents` + `recoveryPause`.
 *
 * @param {object[]} rawSegments     – segments array from backend
 * @param {object[]} [pauseEvents]   – session pause events for pause-aware clock recovery
 * @param {number}   [nowMs]         – wall-clock timestamp override for deterministic tests
 * @param {object}   [recoveryPause] – optional { segmentIndex, frozenAtMs, closedGaps }
 * @returns {Segment[]}
 */
export function normaliseSegments(
  rawSegments,
  pauseEvents = [],
  nowMs = Date.now(),
  recoveryPause = null
) {
  const safeNowMs = parseValidMs(nowMs) ?? Date.now();
  const list = Array.isArray(rawSegments) ? rawSegments : [];
  const firstIncompleteIdx = list.findIndex((s) => !(parseValidMs(s?.completedAt) !== null));

  return list.map((seg, idx) => {
    const safeTotal = clampSeconds(seg?.totalDuration ?? 0);
    const normalisedBase = {
      ...(seg?.id !== undefined ? { id: seg.id } : {}),
      ...(seg?.segmentIndex !== undefined ? { segmentIndex: seg.segmentIndex } : {}),
      type:          seg?.type === 'break' ? 'break' : 'focus',
      totalDuration: safeTotal,
      startedAt:     parseValidMs(seg?.startedAt) !== null ? seg.startedAt : null,
      completedAt:   parseValidMs(seg?.completedAt) !== null ? seg.completedAt : null,
      ...(seg?.elapsedAtPause !== undefined ? { elapsedAtPause: seg.elapsedAtPause } : {}),
      ...(seg?.duration !== undefined ? { duration: seg.duration } : {}),
    };

    const matchesRecoverySeg =
      recoveryPause &&
      (recoveryPause.segmentIndex === undefined || recoveryPause.segmentIndex === idx) &&
      idx === firstIncompleteIdx;

    const elapsedAtPause = recoverElapsed(
      normalisedBase,
      safeNowMs,
      pauseEvents,
      matchesRecoverySeg ? recoveryPause : null
    );

    return {
      ...normalisedBase,
      elapsedAtPause,
      duration: elapsedAtPause,
    };
  });
}

/**
 * Find the index of the first incomplete segment in an array.
 * Returns the last index if all are complete (fallback for corrupted state).
 */
export function findCurrentSegmentIndex(segments) {
  if (!segments?.length) return 0;
  const idx = segments.findIndex((s) => !s.completedAt);
  return idx < 0 ? segments.length - 1 : idx;
}

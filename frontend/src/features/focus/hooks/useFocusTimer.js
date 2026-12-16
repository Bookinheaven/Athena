// ─────────────────────────────────────────────────────────────────────────────
// useFocusTimer
//
// Display-only second-boundary timer hook. Reads from a WallClockTimer ref and
// aligns a single drift-corrected setTimeout to the next integer-second
// boundary so the visual display updates strictly at 1 Hz with zero continuous
// requestAnimationFrame polling.
//
// This hook must NOT contain any business logic.
// It must NOT be used as a source of truth for completion detection.
// ─────────────────────────────────────────────────────────────────────────────

import { useState, useEffect, useRef } from 'react';
import { PHASES } from '../runtime/constants.js';

function readElapsedMs(timer) {
  if (!timer) return 0;
  if (typeof timer.getElapsedMs === 'function') {
    return Math.max(0, timer.getElapsedMs());
  }
  if (typeof timer.getElapsedSeconds === 'function') {
    return Math.max(0, timer.getElapsedSeconds() * 1000);
  }
  return 0;
}

/**
 * @param {object} opts
 * @param {{ current: import('../runtime/timerClock').WallClockTimer | null }} opts.timerRef
 *   The same timerRef from useFocusRuntime.
 * @param {import('../runtime/focusReducer').FocusRuntimeState} opts.runtimeState
 * @returns {{ elapsed: number, timeLeft: number, progress: number }}
 */
export function useFocusTimer({ timerRef, runtimeState }) {
  const [elapsed, setElapsed] = useState(0);
  const timeoutRef = useRef(null);
  const lastRef    = useRef(-1);

  const currentSegment = runtimeState.segments[runtimeState.segmentIndex] ?? null;
  const totalDuration  = currentSegment?.totalDuration ?? 0;
  const isRunning      = runtimeState.phase === PHASES.RUNNING;

  useEffect(() => {
    const clearTick = () => {
      if (timeoutRef.current !== null) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
    };

    if (!isRunning) {
      // When not running, show the static elapsed value from segment state
      const segElapsed = currentSegment?.elapsedAtPause
        ?? currentSegment?.duration
        ?? 0;
      lastRef.current = segElapsed;
      setElapsed((prev) => (prev === segElapsed ? prev : segElapsed));
      clearTick();
      return undefined;
    }

    let cancelled = false;

    const syncAndSchedule = () => {
      if (cancelled) return;
      clearTick();

      const timer = timerRef.current;
      if (!timer || timer.running === false) {
        // Parent runtime effect starts WallClockTimer after child effects on the
        // initial transition to RUNNING; re-check after the current frame.
        timeoutRef.current = setTimeout(syncAndSchedule, 16);
        return;
      }

      const elapsedMs = readElapsedMs(timer);
      const val = Math.floor(elapsedMs / 1000);

      if (val !== lastRef.current) {
        lastRef.current = val;
        setElapsed((prev) => (prev === val ? prev : val));
      }

      if (totalDuration > 0 && val >= totalDuration) {
        return;
      }

      const msUntilNextSecond = 1000 - (elapsedMs % 1000);
      timeoutRef.current = setTimeout(syncAndSchedule, msUntilNextSecond);
    };

    const onWake = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      syncAndSchedule();
    };

    syncAndSchedule();
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('pageshow', onWake);

    return () => {
      cancelled = true;
      clearTick();
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('pageshow', onWake);
    };
  }, [isRunning, timerRef, currentSegment, totalDuration]);

  const clampedElapsed = Math.min(elapsed, totalDuration);
  const timeLeft       = Math.max(0, totalDuration - clampedElapsed);
  const progress       = totalDuration > 0 ? clampedElapsed / totalDuration : 0;

  return { elapsed: clampedElapsed, timeLeft, progress };
}

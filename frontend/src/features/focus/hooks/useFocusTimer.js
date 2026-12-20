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

const sharedTimerChannels = new WeakMap();

function getOrCreateChannel(timerRef) {
  let channel = sharedTimerChannels.get(timerRef);
  if (channel) return channel;

  channel = {
    subscribers: new Set(),
    timeoutId: null,
    lastVal: -1,
    currentSegment: null,
    docTarget: null,
    winTarget: null,
    onWake: null,
    clearTick() {
      if (this.timeoutId !== null) {
        clearTimeout(this.timeoutId);
        this.timeoutId = null;
      }
    },
    getMaxDuration() {
      let max = 0;
      for (const sub of this.subscribers) {
        if (sub.totalDuration > max) max = sub.totalDuration;
      }
      return max;
    },
    syncAndSchedule() {
      this.clearTick();
      if (this.subscribers.size === 0) return;

      const timer = timerRef.current;
      if (!timer || timer.running === false) {
        // Parent runtime effect starts WallClockTimer after child effects on the
        // initial transition to RUNNING; re-check after the current frame.
        this.timeoutId = setTimeout(() => this.syncAndSchedule(), 16);
        return;
      }

      const elapsedMs = readElapsedMs(timer);
      const val = Math.floor(elapsedMs / 1000);

      if (val !== this.lastVal) {
        this.lastVal = val;
        for (const sub of this.subscribers) {
          sub.notify(val);
        }
      }

      const maxDuration = this.getMaxDuration();
      if (maxDuration > 0 && val >= maxDuration) {
        return;
      }

      const msUntilNextSecond = 1000 - (elapsedMs % 1000);
      this.timeoutId = setTimeout(() => this.syncAndSchedule(), msUntilNextSecond);
    },
    attachListeners() {
      if (this.onWake) return;
      this.onWake = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          return;
        }
        this.syncAndSchedule();
      };
      this.docTarget = typeof document !== 'undefined' ? document : null;
      this.winTarget = typeof window !== 'undefined' ? window : null;
      this.docTarget?.addEventListener('visibilitychange', this.onWake);
      this.winTarget?.addEventListener('focus', this.onWake);
      this.winTarget?.addEventListener('pageshow', this.onWake);
    },
    detachListeners() {
      if (!this.onWake) return;
      this.docTarget?.removeEventListener('visibilitychange', this.onWake);
      this.winTarget?.removeEventListener('focus', this.onWake);
      this.winTarget?.removeEventListener('pageshow', this.onWake);
      this.docTarget = null;
      this.winTarget = null;
      this.onWake = null;
    },
    subscribe(sub) {
      const isFirst = this.subscribers.size === 0;
      const segmentChanged = sub.currentSegment !== this.currentSegment;
      this.subscribers.add(sub);

      if (isFirst) {
        this.currentSegment = sub.currentSegment;
        this.lastVal = -1;
        this.attachListeners();
        this.syncAndSchedule();
      } else if (segmentChanged) {
        this.currentSegment = sub.currentSegment;
        this.lastVal = -1;
        this.syncAndSchedule();
      } else if (this.lastVal >= 0) {
        sub.notify(this.lastVal);
      } else if (this.timeoutId === null) {
        this.syncAndSchedule();
      }

      return () => {
        this.subscribers.delete(sub);
        if (this.subscribers.size === 0) {
          this.clearTick();
          this.detachListeners();
          this.lastVal = -1;
          this.currentSegment = null;
        }
      };
    },
  };

  sharedTimerChannels.set(timerRef, channel);
  return channel;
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
  const lastRef = useRef(-1);

  const currentSegment = runtimeState.segments[runtimeState.segmentIndex] ?? null;
  const totalDuration  = currentSegment?.totalDuration ?? 0;
  const isRunning      = runtimeState.phase === PHASES.RUNNING;

  useEffect(() => {
    if (!isRunning) {
      // When not running, show the static elapsed value from segment state
      const segElapsed = currentSegment?.elapsedAtPause
        ?? currentSegment?.duration
        ?? 0;
      lastRef.current = segElapsed;
      setElapsed((prev) => (prev === segElapsed ? prev : segElapsed));
      return undefined;
    }

    if (!timerRef || typeof timerRef !== 'object') {
      return undefined;
    }

    const channel = getOrCreateChannel(timerRef);
    return channel.subscribe({
      currentSegment,
      totalDuration,
      notify: (val) => {
        if (val !== lastRef.current) {
          lastRef.current = val;
          setElapsed((prev) => (prev === val ? prev : val));
        }
      },
    });
  }, [isRunning, timerRef, currentSegment, totalDuration]);

  const clampedElapsed = Math.min(elapsed, totalDuration);
  const timeLeft       = Math.max(0, totalDuration - clampedElapsed);
  const progress       = totalDuration > 0 ? clampedElapsed / totalDuration : 0;

  return { elapsed: clampedElapsed, timeLeft, progress };
}

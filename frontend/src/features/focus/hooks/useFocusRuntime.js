import { useState, useReducer, useRef, useCallback, useEffect, useMemo } from 'react';
import { PHASES, EVENTS, EFFECTS } from '../runtime/constants.js';
import { transition, INITIAL_STATE } from '../runtime/focusReducer.js';
import { WallClockTimer } from '../runtime/timerClock.js';
import { PersistenceQueue } from '../runtime/persistenceQueue.js';
import {
  createSegments,
  recoverElapsed,
  findOpenPauseEvent,
  findCurrentSegmentIndex,
} from '../runtime/segmentUtils.js';
import sessionService from '../../../../services/sessionService.js';
import { v4 as uuidv4 } from 'uuid';

const RECOVERY_STORAGE_PREFIX = 'focus_recovery_state_v1';

function getRecoveryStorageKey(userId, sessionId) {
  if (!sessionId) return null;
  return `${RECOVERY_STORAGE_PREFIX}_${userId || 'anon'}_${sessionId}`;
}

function readRecoveryState(userId, sessionId) {
  const key = getRecoveryStorageKey(userId, sessionId);
  if (!key || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeRecoveryState(userId, sessionId, recoveryPause) {
  const key = getRecoveryStorageKey(userId, sessionId);
  if (!key || typeof localStorage === 'undefined') return;
  try {
    if (recoveryPause) {
      localStorage.setItem(key, JSON.stringify(recoveryPause));
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage access errors in restricted/headless contexts
  }
}

function hasExplicitTaskContext(ctx) {
  return Boolean(
    ctx?.source &&
      (ctx?.title || (Array.isArray(ctx?.taskIds) && ctx.taskIds.length > 0) || ctx?.routineStepOccurrenceId)
  );
}

function normalizeTaskIdList(taskIds) {
  if (!Array.isArray(taskIds)) return [];
  return [...new Set(taskIds.map(String))].sort();
}

function isSameSessionTarget(state, ctx) {
  if (!ctx || !state) return false;
  if (ctx.scheduleBlockId && state.scheduleBlockId) {
    return String(ctx.scheduleBlockId) === String(state.scheduleBlockId);
  }
  if (ctx.routineStepOccurrenceId && state.routineStepOccurrenceId) {
    return String(ctx.routineStepOccurrenceId) === String(state.routineStepOccurrenceId);
  }
  const incomingIds = normalizeTaskIdList(ctx.taskIds);
  const currentIds = normalizeTaskIdList(state.taskIds);
  if (incomingIds.length > 0 || currentIds.length > 0) {
    return (
      incomingIds.length === currentIds.length &&
      incomingIds.every((id, idx) => id === currentIds[idx])
    );
  }
  return Boolean(ctx.title && ctx.title === state.sessionTitle);
}

function buildPromptSnapshotFromState(state) {
  return {
    sessionId: state.sessionId,
    title: state.sessionTitle || 'Untitled Work',
    plannedDuration: state.plannedDuration || 1500,
    sessionSegments: Array.isArray(state.segments) ? state.segments : [],
    startedAt: state.segments?.[0]?.startedAt || null,
    status: 'active',
  };
}

/**
 * 
 * @param {Array} effectsAccumRef - Mutable array ref to accumulate effects
 * @returns {function} Reducer wrapper function: (state, event) => nextState
 */
function makeReducer(effectsAccumRef) {
  return function reducerWrapper(state, event) {
    const { state: nextState, effects } = transition(state, event);
    // Accumulate effects without touching React state
    if (effects.length > 0) {
      effectsAccumRef.current.push(...effects);
    }
    return nextState;
  };
}

// Hooks

/**
 * @param {object} opts
 * @param {object}   opts.context Navigation context from React Router location.state
 * @param {object}   opts.settings Current session settings (breakDuration etc.)
 * @param {function} opts.onSoundEvent Called with { event, segType } for audio
 * @param {string}   opts.userId Required for log/debug; not used for scoping here
 */
export function useFocusRuntime({ context = {}, settings = {}, onSoundEvent, userId } = {}) {
  const effectsAccumRef = useRef([]);

  const [runtimeState, rawDispatch] = useReducer(
    makeReducer(effectsAccumRef),
    INITIAL_STATE,
  );

  // Active session conflict/recovery prompt state (cross-device or reopened tab)
  const [pendingSessionPrompt, setPendingSessionPrompt] = useState(null);

  // Stable refs
  const timerRef = useRef(null);   // WallClockTimer instance
  const completionRef = useRef(null);   // clearTimeout handle for segment boundary
  const queueRef = useRef(null);   // PersistenceQueue instance
  const settingsRef = useRef(settings);
  const contextRef = useRef(context);
  const onSoundRef = useRef(onSoundEvent);
  const runtimeStateRef = useRef(runtimeState);
  const lastRecoverySessionRef = useRef(null);
  const pendingSessionPromptRef = useRef(pendingSessionPrompt);
  const fetchEpochRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => { settingsRef.current = settings; }, [settings]);
  useEffect(() => { contextRef.current = context; }, [context]);
  useEffect(() => { onSoundRef.current = onSoundEvent; }, [onSoundEvent]);
  useEffect(() => { runtimeStateRef.current = runtimeState; }, [runtimeState]);
  useEffect(() => { pendingSessionPromptRef.current = pendingSessionPrompt; }, [pendingSessionPrompt]);

  // Sync recovery-induced pause state to user-scoped localStorage so repeated
  // reloads without resuming preserve the initial freeze timestamp cleanly.
  useEffect(() => {
    const sid = runtimeState.sessionId;
    if (runtimeState.phase === PHASES.COMPLETED || runtimeState.phase === PHASES.COMPLETING) {
      writeRecoveryState(userId, sid, null);
      lastRecoverySessionRef.current = null;
      return;
    }

    if (runtimeState.backendCreated && sid) {
      writeRecoveryState(userId, sid, runtimeState.recoveryPause || null);
      lastRecoverySessionRef.current = sid;
      return;
    }

    if (runtimeState.phase === PHASES.IDLE && lastRecoverySessionRef.current) {
      writeRecoveryState(userId, lastRecoverySessionRef.current, null);
      lastRecoverySessionRef.current = null;
    }
  }, [
    userId,
    runtimeState.phase,
    runtimeState.sessionId,
    runtimeState.backendCreated,
    runtimeState.recoveryPause,
  ]);

  // dispatch (public - wraps rawDispatch with timestamp injection) 
  const dispatch = useCallback((event) => {
    rawDispatch(event);
  }, [rawDispatch]);

  // Save function 

  /**
   * Build PATCH payloads for each write type and call sessionService.
   */
  const save = useCallback(async (type, payload) => {
    const state = runtimeStateRef.current;
    const targetSessionId = payload?.sessionId || state.sessionId;
    if (!targetSessionId) return;

    const base = { sessionId: targetSessionId };

    switch (type) {
      case 'pause':
        await sessionService.updateProgress({
          ...base,
          segment: {
            segmentIndex: payload?.segmentIndex ?? state.segmentIndex,
            duration: payload.elapsedSeconds,
          },
          pauseEvents: payload?.pauseEvents ?? state.pauseEvents,
        });
        break;

      case 'resume':
        await sessionService.updateProgress({
          ...base,
          pauseEvents: payload.pauseEvents,
        });
        break;

      case 'pause_reason':
        await sessionService.updateProgress({
          ...base,
          pauseEvents: payload.pauseEvents,
        });
        break;

      case 'segment_complete': {
        const completedSeg = payload?.segment || state.segments?.[payload.segmentIndex];
        await sessionService.updateProgress({
          ...base,
          segment: {
            segmentIndex: payload.segmentIndex,
            duration: completedSeg?.duration ?? completedSeg?.totalDuration ?? 0,
            startedAt: completedSeg?.startedAt || undefined,
            completedAt: completedSeg?.completedAt || new Date().toISOString(),
          },
        });
        break;
      }

      case 'complete': {
        const segmentsSnapshot = payload?.segments || state.segments || [];
        await sessionService.updateProgress({
          ...base,
          status: 'completed',
          duration: segmentsSnapshot.reduce((s, seg) => s + (seg.duration || 0), 0),
          sessionSegments: segmentsSnapshot.map((seg, idx) => ({
            segmentIndex: idx,
            type: seg.type,
            duration: seg.duration || 0,
            totalDuration: seg.totalDuration,
            startedAt: seg.startedAt,
            completedAt: seg.completedAt,
          })),
          sessionStats: payload?.sessionStats || state.sessionStats,
          pauseEvents: payload?.pauseEvents ?? state.pauseEvents,
        });
        break;
      }

      case 'progress':
        await sessionService.checkpointProgress({
          sessionId: targetSessionId,
          checkpointRevision: payload?.checkpointRevision,
          duration: payload?.duration,
          totalFocusMinutes: payload?.totalFocusMinutes,
          totalBreakMinutes: payload?.totalBreakMinutes,
          sessionSegments: payload?.sessionSegments,
          pauseEvents: payload?.pauseEvents,
          sessionStats: payload?.sessionStats,
        });
        break;

      case 'title':
        await sessionService.updateProgress({ ...base, title: payload.title });
        break;

      case 'abandon': {
        const segmentsSnapshot = payload?.segments || state.segments || [];
        await sessionService.updateProgress({
          ...base,
          status: 'abandoned',
          segment: payload?.segmentIndex !== undefined ? {
            segmentIndex: payload.segmentIndex,
            duration: payload.elapsedSeconds,
          } : undefined,
          sessionSegments: segmentsSnapshot.map((seg, idx) => ({
            segmentIndex: idx,
            type: seg.type,
            duration:
              idx === payload?.segmentIndex
                ? Math.max(seg.duration || 0, Number(payload.elapsedSeconds) || 0)
                : seg.duration || 0,
            totalDuration: seg.totalDuration,
            startedAt: seg.startedAt,
            completedAt: seg.completedAt,
          })),
          pauseEvents: payload?.pauseEvents ?? state.pauseEvents,
          sessionStats: payload?.sessionStats || state.sessionStats,
        });
        break;
      }

      default:
        break;
    }
  }, []);

  // Initialise the PersistenceQueue 
  useEffect(() => {
    queueRef.current = new PersistenceQueue(save, (status) => {
      dispatch({ type: EVENTS.SAVE_STATUS, payload: { status } });
    });
    return () => {
      queueRef.current?.flush();
    };
  }, [save, dispatch]);

  // Timer helpers 
  const clearCompletionTimeout = useCallback(() => {
    if (completionRef.current != null) {
      clearTimeout(completionRef.current);
      completionRef.current = null;
    }
  }, []);

  /**
   * Schedule a single wall-clock setTimeout that fires when the segment should
   * complete, re-arming cleanly if timer jitter fires early or after wakeup.
   *
   * @param {number} segmentIndex
   */
  const scheduleSegmentCompletion = useCallback((segmentIndex) => {
    clearCompletionTimeout();

    const state = runtimeStateRef.current;
    if (state.phase !== PHASES.RUNNING) return;
    if (state.segmentIndex !== segmentIndex) return;
    const seg = state.segments[segmentIndex];
    if (!seg || seg.completedAt) return;

    const targetMs = seg.totalDuration * 1000;
    const activeRecovery =
      state.recoveryPause?.segmentIndex === segmentIndex ? state.recoveryPause : null;
    const elapsedMs = timerRef.current
      ? timerRef.current.getElapsedMs()
      : recoverElapsed(seg, Date.now(), state.pauseEvents, activeRecovery) * 1000;
    const remainingMs = Math.max(0, targetMs - elapsedMs);

    if (remainingMs <= 0) {
      dispatch({
        type: EVENTS.SEGMENT_COMPLETE,
        payload: { completedAtIso: new Date().toISOString() },
      });
      return;
    }

    completionRef.current = setTimeout(() => {
      completionRef.current = null;
      const current = runtimeStateRef.current;
      if (current.phase !== PHASES.RUNNING) return;
      if (current.segmentIndex !== segmentIndex) return;
      const currentSeg = current.segments[segmentIndex];
      if (!currentSeg || currentSeg.completedAt) return;

      const actualElapsedMs = timerRef.current
        ? timerRef.current.getElapsedMs()
        : targetMs;
      if (actualElapsedMs < targetMs) {
        // Early timer jitter: re-arm for the remaining milliseconds
        scheduleSegmentCompletion(segmentIndex);
        return;
      }

      dispatch({
        type: EVENTS.SEGMENT_COMPLETE,
        payload: { completedAtIso: new Date().toISOString() },
      });
    }, remainingMs);
  }, [clearCompletionTimeout, dispatch]);

  /**
   * Re-evaluate active segment completion on foreground / focus / wakeup and
   * re-align the boundary timeout if still running in case background throttling
   * delayed or drifted the scheduled timer.
   */
  const checkSegmentCompletion = useCallback(() => {
    const current = runtimeStateRef.current;
    if (current.phase !== PHASES.RUNNING) return;
    const seg = current.segments[current.segmentIndex];
    if (!seg || seg.completedAt) return;

    const timer = timerRef.current;
    if (!timer) return;

    const elapsedMs = timer.getElapsedMs();
    const targetMs = seg.totalDuration * 1000;
    if (elapsedMs >= targetMs) {
      clearCompletionTimeout();
      dispatch({
        type: EVENTS.SEGMENT_COMPLETE,
        payload: { completedAtIso: new Date().toISOString() },
      });
    } else {
      scheduleSegmentCompletion(current.segmentIndex);
    }
  }, [clearCompletionTimeout, dispatch, scheduleSegmentCompletion]);

  useEffect(() => {
    return () => {
      clearCompletionTimeout();
    };
  }, [clearCompletionTimeout]);

  const startTimer = useCallback((segmentIndex) => {
    const state = runtimeStateRef.current;
    const seg = state.segments[segmentIndex];
    if (!seg) return;

    const elapsedMs = (seg.elapsedAtPause || 0) * 1000;

    if (!timerRef.current) {
      timerRef.current = new WallClockTimer(elapsedMs);
    } else {
      timerRef.current.syncTo(elapsedMs);
    }
    timerRef.current.start();
    scheduleSegmentCompletion(segmentIndex);
  }, [scheduleSegmentCompletion]);

  const stopTimer = useCallback(() => {
    timerRef.current?.pause();
    clearCompletionTimeout();
  }, [clearCompletionTimeout]);

  const resetTimer = useCallback(() => {
    timerRef.current?.reset();
    clearCompletionTimeout();
    timerRef.current = null;
  }, [clearCompletionTimeout]);

  // Effect executor

  /**
   * After every state change, drain any accumulated effects.
   * Effects are plain objects { type, payload? }.
   */
  useEffect(() => {
    const pending = effectsAccumRef.current.splice(0);
    if (!pending.length) return;

    for (const effect of pending) {
      executeEffect(effect);
    }
  }); // no dependency array - runs after every render (cheap: splice is O(n) on small arrays)

  function executeEffect(effect) {
    const { type, payload = {} } = effect;

    switch (type) {

      case EFFECTS.FETCH_ACTIVE_SESSION: {
        const reqEpoch = ++fetchEpochRef.current;
        sessionService.getActiveSession()
          .then((session) => {
            if (!isMountedRef.current || fetchEpochRef.current !== reqEpoch) return;
            // Guard: If runtime is already running, paused, or completing, ignore late bootstrap
            const currentPhase = runtimeStateRef.current.phase;
            if (
              currentPhase === PHASES.RUNNING ||
              currentPhase === PHASES.PAUSED ||
              currentPhase === PHASES.COMPLETING
            ) {
              return;
            }

            const isExplicitResume = Boolean(contextRef.current?.resume);
            const hasExplicitNewTask = hasExplicitTaskContext(contextRef.current);

            // Check if segments are all complete
            const segments = session?.sessionSegments || [];
            const allComplete = segments.length > 0 && segments.every((s) => s.completedAt);

            if (session?.status === 'active' && !allComplete) {
              const nowMs = Date.now();
              const existingRecovery = readRecoveryState(userId, session.sessionId);
              if (isExplicitResume) {
                dispatch({
                  type: EVENTS.SESSION_LOADED,
                  payload: {
                    session,
                    recoveredAtMs: nowMs,
                    recoveryState: existingRecovery,
                  },
                });
              } else {
                // Freeze active running recovery window on initial prompt arrival so waiting
                // before clicking Continue or reloading again never counts wait time.
                const activeIdx = findCurrentSegmentIndex(segments);
                const activeSeg = segments[activeIdx];
                const openUserPause = findOpenPauseEvent(session.pauseEvents || []);
                if (
                  activeSeg?.startedAt &&
                  !activeSeg?.completedAt &&
                  !openUserPause &&
                  !existingRecovery?.frozenAtMs
                ) {
                  writeRecoveryState(userId, session.sessionId, {
                    segmentIndex: activeIdx,
                    frozenAtMs: nowMs,
                    closedGaps: Array.isArray(existingRecovery?.closedGaps)
                      ? existingRecovery.closedGaps
                      : [],
                  });
                }
                // Prompt user to choose between continuing or starting fresh
                setPendingSessionPrompt({
                  session,
                  incomingContext: contextRef.current || null,
                  hasExplicitNewTask,
                });
                // Calmly transition from LOADING to IDLE so the workspace renders behind the prompt
                dispatch({
                  type: EVENTS.NO_SESSION,
                  payload: {
                    context: {
                      ...(contextRef.current || {}),
                      plannedDuration:
                        contextRef.current?.plannedDuration ??
                        settingsRef.current?.focusDuration ??
                        1500,
                    },
                    existingSessionToAbandon: null, // Do not abandon until user explicitly confirms!
                  },
                });
              }
            } else {
              if (session?.sessionId) {
                writeRecoveryState(userId, session.sessionId, null);
              }
              dispatch({
                type: EVENTS.NO_SESSION,
                payload: {
                  context: {
                    ...(contextRef.current || {}),
                    plannedDuration:
                      contextRef.current?.plannedDuration ??
                      settingsRef.current?.focusDuration ??
                      1500,
                  },
                  existingSessionToAbandon: session?.status === 'active' && hasExplicitNewTask ? session : null,
                },
              });
            }
          })
          .catch((err) => {
            if (!isMountedRef.current || fetchEpochRef.current !== reqEpoch) return;
            console.error('[useFocusRuntime] Failed to fetch active session:', err);
            const currentPhase = runtimeStateRef.current.phase;
            if (
              currentPhase === PHASES.RUNNING ||
              currentPhase === PHASES.PAUSED ||
              currentPhase === PHASES.COMPLETING
            ) {
              return;
            }
            dispatch({
              type: EVENTS.NO_SESSION,
              payload: { context: contextRef.current },
            });
          });
        break;
      }

      case EFFECTS.POST_SESSION: {
        const state = runtimeStateRef.current;
        const settings = settingsRef.current;
        const ctx = contextRef.current;

        // Build the start payload
        const startPayload = {
          sessionId: state.sessionId || uuidv4(),
          title: state.sessionTitle,
          plannedDuration: state.plannedDuration,
          sessionType: state.sessionType,
          taskIds: state.taskIds || [],
          sessionSegments: state.segments,
          totalBreakMinutes: 0,
          totalFocusMinutes: 0,
          pauseEvents: [],
        };

        if (state.scheduleBlockId) {
          startPayload.scheduleBlockId = state.scheduleBlockId;
        }
        if (state.routineOccurrenceId) {
          startPayload.routineOccurrenceId = state.routineOccurrenceId;
        }
        if (state.routineStepOccurrenceId) {
          startPayload.routineStepOccurrenceId = state.routineStepOccurrenceId;
        }

        sessionService.startSession(startPayload)
          .then(() => {
            dispatch({
              type: EVENTS.SESSION_CREATED,
              payload: { sessionId: startPayload.sessionId },
            });
            triggerCheckpoint();
          })
          .catch((err) => {
            console.error('[useFocusRuntime] Session creation failed:', err);
            // Continue locally — session is already RUNNING in state
          });
        break;
      }

      case EFFECTS.START_TIMER: {
        const targetIndex = payload.segmentIndex ?? runtimeStateRef.current.segmentIndex;
        startTimer(targetIndex);
        if (targetIndex > 0 && runtimeStateRef.current.backendCreated) {
          triggerCheckpoint();
        }
        break;
      }

      case EFFECTS.STOP_TIMER:
        stopTimer();
        break;

      case EFFECTS.RESET_TIMER:
        resetTimer();
        break;

      case EFFECTS.PATCH_PAUSE:
        queueRef.current?.enqueue('pause', payload);
        triggerCheckpoint();
        break;

      case EFFECTS.PATCH_PAUSE_REASON:
        queueRef.current?.enqueue('pause_reason', payload);
        triggerCheckpoint();
        break;

      case EFFECTS.PATCH_RESUME:
        queueRef.current?.enqueue('resume', payload);
        triggerCheckpoint();
        break;

      case EFFECTS.PATCH_SEGMENT_COMPLETE:
        queueRef.current?.enqueue('segment_complete', payload);
        triggerCheckpoint();
        break;

      case EFFECTS.PATCH_COMPLETE:
        queueRef.current?.enqueue('complete', payload);
        queueRef.current?.flush({ throwOnError: true }).then(() => {
          // After the write drains, confirm or fail
          const state = runtimeStateRef.current;
          if (state.phase === PHASES.COMPLETING) {
            dispatch({ type: EVENTS.COMPLETE_CONFIRMED });
          }
        }).catch((err) => {
          dispatch({
            type: EVENTS.COMPLETE_FAILED,
            payload: { error: err },
          });
        });
        break;

      case EFFECTS.PATCH_ABANDON:
        queueRef.current?.enqueue('abandon', payload);
        queueRef.current?.flush();
        break;

      case EFFECTS.PATCH_TITLE:
        queueRef.current?.enqueue('title', payload);
        queueRef.current?.flush();
        break;

      case EFFECTS.PATCH_PROGRESS:
        queueRef.current?.enqueue('progress', payload);
        break;

      case EFFECTS.PLAY_SOUND:
        onSoundRef.current?.(payload);
        break;

      default:
        break;
    }
  }

  // Active-session progress checkpointing (2-minute cadence + lifecycle)
  const CHECKPOINT_INTERVAL_MS = 2 * 60 * 1000; // 2 minutes
  const checkpointRevisionRef = useRef(runtimeState.checkpointRevision || 0);
  const checkpointTimerRef = useRef(null);

  // Sync checkpoint revision counter whenever loaded/recovered from backend
  useEffect(() => {
    if (runtimeState.checkpointRevision !== undefined) {
      checkpointRevisionRef.current = Math.max(
        checkpointRevisionRef.current,
        runtimeState.checkpointRevision || 0
      );
    }
  }, [runtimeState.checkpointRevision]);

  const triggerCheckpoint = useCallback(() => {
    const state = runtimeStateRef.current;
    if (!state.sessionId || !state.backendCreated) return;
    if (state.phase !== PHASES.RUNNING && state.phase !== PHASES.PAUSED) return;

    checkpointRevisionRef.current += 1;
    const revision = checkpointRevisionRef.current;

    const currentElapsed = timerRef.current
      ? timerRef.current.getElapsedSeconds()
      : (state.segments[state.segmentIndex]?.elapsedAtPause || 0);

    const segments = (state.segments || []).map((seg, idx) => {
      let duration = seg.duration || 0;
      if (idx === state.segmentIndex) {
        duration = Math.max(duration, currentElapsed);
      }
      return {
        type: seg.type,
        totalDuration: seg.totalDuration,
        duration,
        startedAt: seg.startedAt,
        completedAt: seg.completedAt,
      };
    });

    const totalDuration = segments.reduce((sum, s) => sum + (s.duration || 0), 0);
    const totalFocusSeconds = segments
      .filter((s) => s.type === 'focus')
      .reduce((sum, s) => sum + (s.duration || 0), 0);
    const totalBreakSeconds = segments
      .filter((s) => s.type === 'break')
      .reduce((sum, s) => sum + (s.duration || 0), 0);

    queueRef.current?.enqueue('progress', {
      sessionId: state.sessionId,
      checkpointRevision: revision,
      duration: totalDuration,
      totalFocusMinutes: Math.floor(totalFocusSeconds / 60),
      totalBreakMinutes: Math.floor(totalBreakSeconds / 60),
      sessionSegments: segments,
      pauseEvents: state.pauseEvents,
      sessionStats: state.sessionStats,
    });
  }, []);

  // 2-minute periodic checkpoint during RUNNING phase
  useEffect(() => {
    if (
      runtimeState.phase === PHASES.RUNNING &&
      runtimeState.sessionId &&
      runtimeState.backendCreated
    ) {
      checkpointTimerRef.current = setInterval(() => {
        triggerCheckpoint();
      }, CHECKPOINT_INTERVAL_MS);

      return () => {
        if (checkpointTimerRef.current) {
          clearInterval(checkpointTimerRef.current);
          checkpointTimerRef.current = null;
        }
      };
    } else {
      if (checkpointTimerRef.current) {
        clearInterval(checkpointTimerRef.current);
        checkpointTimerRef.current = null;
      }
    }
  }, [
    runtimeState.phase,
    runtimeState.sessionId,
    runtimeState.backendCreated,
    triggerCheckpoint,
  ]);

  // Lifecycle listeners: visibilitychange (hidden) and beforeunload / pagehide
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        const state = runtimeStateRef.current;
        if (state.phase === PHASES.RUNNING || state.phase === PHASES.PAUSED) {
          triggerCheckpoint();
          queueRef.current?.flush();
        }
      }
    };

    const handleBeforeUnload = () => {
      const state = runtimeStateRef.current;
      if (state.phase === PHASES.RUNNING || state.phase === PHASES.PAUSED) {
        triggerCheckpoint();
        queueRef.current?.flush();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', handleBeforeUnload);
      window.addEventListener('pagehide', handleBeforeUnload);
    }

    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', handleBeforeUnload);
        window.removeEventListener('pagehide', handleBeforeUnload);
      }
    };
  }, [triggerCheckpoint]);

  // Auto-start READY segments
  // When phase transitions to READY:
  //  - If next segment is focus → auto-start
  //  - If next segment is break AND autoStartBreaks is true → auto-start
  //  - Otherwise → wait for user interaction
  useEffect(() => {
    if (runtimeState.phase !== PHASES.READY) return;

    const seg = runtimeState.segments[runtimeState.segmentIndex];
    if (!seg) return;

    const shouldAutoStart =
      seg.type === 'focus' || settingsRef.current.autoStartBreaks;

    if (shouldAutoStart) {
      dispatch({
        type: EVENTS.START,
        payload: { startedAtIso: new Date().toISOString() },
      });
    }
    // else: leave in READY, UI shows Break UI with manual start button
  }, [runtimeState.phase, runtimeState.segmentIndex, dispatch]);

  // MOUNT: bootstrap on first render
  useEffect(() => {
    dispatch({ type: EVENTS.MOUNT });
  }, []);

  // Source-based auto-start after NO_SESSION resolution
  // When an entry point (Today/Planner/Timeline) navigates to Focus with context
  // and there is no existing backend session, we want to auto-start immediately
  // (matching the current behaviour where Today/Planner pre-created the session).
  useEffect(() => {
    if (pendingSessionPrompt) return; // Do not auto-start while user decision is pending!
    if (runtimeState.phase !== PHASES.IDLE) return;
    const src = runtimeState.source;
    if (!src || src === 'direct') return;

    // Build segments from current settings
    const s = settingsRef.current;
    const segs = createSegments(
      runtimeState.plannedDuration,
      s.breakDuration ?? 5 * 60,
      s.breaksNumber ?? 4,
      { skipBreaks: Boolean(s.skipBreaks) },
    );

    dispatch({
      type: EVENTS.START,
      payload: {
        segments: segs,
        startedAtIso: new Date().toISOString(),
      },
    });
  }, [pendingSessionPrompt, runtimeState.phase, runtimeState.source, dispatch]);

  // Immediate recalculation & timer re-alignment on visibility / focus / wakeup
  useEffect(() => {
    const onResume = () => {
      if (document.visibilityState === 'visible') {
        checkSegmentCompletion();
      }
    };
    const onWindowFocus = () => {
      checkSegmentCompletion();
    };

    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('focus', onWindowFocus);
    window.addEventListener('pageshow', onWindowFocus);

    return () => {
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('focus', onWindowFocus);
      window.removeEventListener('pageshow', onWindowFocus);
    };
  }, [checkSegmentCompletion]);

  // Public commands (typed, stable references)

  const cmdStart = useCallback((segments, plannedDurationOverride) => {
    const current = runtimeStateRef.current;
    const isStartingFromReady =
      current.phase === PHASES.READY && current.segments.length > 0;
    const segs = isStartingFromReady
      ? undefined
      : segments || (() => {
          const s = settingsRef.current;
          return createSegments(
            plannedDurationOverride ?? current.plannedDuration,
            s.breakDuration ?? 5 * 60,
            s.breaksNumber ?? 4,
            { skipBreaks: Boolean(s.skipBreaks) },
          );
        })();

    dispatch({
      type: EVENTS.START,
      payload: {
        segments: segs,
        startedAtIso: new Date().toISOString(),
        plannedDuration: isStartingFromReady ? undefined : plannedDurationOverride,
      },
    });
  }, [dispatch]);

  const cmdPause = useCallback((reason) => {
    const elapsed = timerRef.current?.getElapsedSeconds() ?? 0;
    dispatch({
      type: EVENTS.PAUSE,
      payload: { pausedAtMs: Date.now(), elapsedSeconds: elapsed, reason },
    });
  }, [dispatch]);

  const cmdSetPauseReason = useCallback((reason) => {
    dispatch({
      type: EVENTS.SET_PAUSE_REASON,
      payload: { reason },
    });
  }, [dispatch]);

  const cmdResume = useCallback(() => {
    dispatch({
      type: EVENTS.RESUME,
      payload: { resumedAtMs: Date.now() },
    });
  }, [dispatch]);

  const cmdSkipBreak = useCallback(() => {
    const current = runtimeStateRef.current;
    const currentSeg = current.segments?.[current.segmentIndex];
    if (
      (current.phase !== PHASES.READY &&
        current.phase !== PHASES.RUNNING &&
        current.phase !== PHASES.PAUSED) ||
      !currentSeg ||
      currentSeg.type !== 'break' ||
      currentSeg.completedAt
    ) {
      return;
    }

    const nowMs = Date.now();
    const elapsedSeconds =
      current.phase === PHASES.RUNNING && timerRef.current
        ? timerRef.current.getElapsedSeconds()
        : (currentSeg.elapsedAtPause ?? currentSeg.duration ?? 0);

    dispatch({
      type: EVENTS.SKIP_BREAK,
      payload: {
        expectedSegmentIndex: current.segmentIndex,
        skippedAtIso: new Date(nowMs).toISOString(),
        skippedAtMs: nowMs,
        elapsedSeconds,
      },
    });
  }, [dispatch]);

  const cmdStop = useCallback(() => {
    dispatch({ type: EVENTS.STOP });
  }, [dispatch]);

  const cmdDiscard = useCallback(() => {
    const elapsed = timerRef.current?.getElapsedSeconds() ?? 0;
    dispatch({
      type: EVENTS.DISCARD,
      payload: {
        elapsedSeconds: elapsed,
        segmentIndex: runtimeStateRef.current.segmentIndex,
      },
    });
  }, [dispatch]);

  const cmdReset = useCallback(() => {
    dispatch({ type: EVENTS.RESET });
  }, [dispatch]);

  const cmdSetTitle = useCallback((title) => {
    dispatch({ type: EVENTS.SET_TITLE, payload: { title } });
  }, [dispatch]);

  const cmdSetTodos = useCallback((todos) => {
    dispatch({ type: EVENTS.SET_TODOS, payload: { todos } });
  }, [dispatch]);

  const cmdRetryComplete = useCallback(() => {
    if (runtimeStateRef.current.phase !== PHASES.COMPLETING) return;
    const state = runtimeStateRef.current;
    queueRef.current?.enqueue('complete', {
      sessionId: state.sessionId,
      segments: state.segments,
      pauseEvents: state.pauseEvents,
      sessionStats: state.sessionStats,
    });
    queueRef.current?.flush({ throwOnError: true }).then(() => {
      dispatch({ type: EVENTS.COMPLETE_CONFIRMED });
    }).catch((err) => {
      dispatch({ type: EVENTS.COMPLETE_FAILED, payload: { error: err } });
    });
  }, [dispatch]);

  const cmdForceSave = useCallback(async () => {
    await queueRef.current?.flush();
  }, []);

  const cmdGetElapsed = useCallback(() => {
    return timerRef.current?.getElapsedSeconds() ?? 0;
  }, []);

  const cmdSyncNavigationContext = useCallback((navCtx) => {
    if (!navCtx) return;
    const current = runtimeStateRef.current;
    const activePrompt = pendingSessionPromptRef.current;

    if (navCtx.resume) {
      if (activePrompt?.session) {
        if (
          current.phase === PHASES.RUNNING ||
          current.phase === PHASES.PAUSED ||
          current.phase === PHASES.READY ||
          current.phase === PHASES.COMPLETING
        ) {
          setPendingSessionPrompt(null);
          return;
        }
        dispatch({
          type: EVENTS.SESSION_LOADED,
          payload: {
            session: activePrompt.session,
            recoveredAtMs: Date.now(),
            recoveryState: readRecoveryState(userId, activePrompt.session.sessionId),
          },
        });
        setPendingSessionPrompt(null);
        return;
      }

      if (current.phase === PHASES.LOADING) {
        contextRef.current = { ...navCtx };
      }
      return;
    }

    const explicitTask = hasExplicitTaskContext(navCtx);
    const resolvedCtx = {
      ...navCtx,
      plannedDuration:
        navCtx.plannedDuration ?? settingsRef.current?.focusDuration ?? 1500,
    };

    if (activePrompt?.session) {
      if (explicitTask) {
        setPendingSessionPrompt((prev) =>
          prev
            ? {
                ...prev,
                incomingContext: resolvedCtx,
                hasExplicitNewTask: true,
              }
            : prev
        );
      }
      return;
    }

    if (current.phase === PHASES.LOADING) {
      contextRef.current = resolvedCtx;
      return;
    }

    if (
      current.phase === PHASES.RUNNING ||
      current.phase === PHASES.PAUSED ||
      current.phase === PHASES.READY ||
      current.phase === PHASES.COMPLETING
    ) {
      if (explicitTask && !isSameSessionTarget(current, resolvedCtx)) {
        setPendingSessionPrompt({
          session: buildPromptSnapshotFromState(current),
          incomingContext: resolvedCtx,
          hasExplicitNewTask: true,
          isInMemoryConflict: true,
        });
      }
      return;
    }

    contextRef.current = resolvedCtx;
    dispatch({
      type: EVENTS.NO_SESSION,
      payload: { context: resolvedCtx },
    });
  }, [dispatch, userId]);

  const cmdStartWithContext = useCallback((navCtx) => {
    cmdSyncNavigationContext(navCtx);
  }, [cmdSyncNavigationContext]);

  const cmdResolveSessionPrompt = useCallback((choice) => {
    setPendingSessionPrompt((currentPrompt) => {
      if (!currentPrompt) return null;
      const { session, incomingContext, isInMemoryConflict } = currentPrompt;
      const current = runtimeStateRef.current;

      if (choice === 'resume') {
        // Keep active in-memory session running/paused without resetting WallClockTimer
        if (
          isInMemoryConflict &&
          (current.phase === PHASES.RUNNING ||
            current.phase === PHASES.PAUSED ||
            current.phase === PHASES.READY ||
            current.phase === PHASES.COMPLETING) &&
          current.sessionId === session.sessionId
        ) {
          return null;
        }
        dispatch({
          type: EVENTS.SESSION_LOADED,
          payload: {
            session,
            recoveredAtMs: Date.now(),
            recoveryState: readRecoveryState(userId, session.sessionId),
          },
        });
      } else {
        writeRecoveryState(userId, session.sessionId, null);
        // Abandon existing session on backend and initialize new session
        dispatch({
          type: EVENTS.NO_SESSION,
          payload: {
            context: incomingContext,
            existingSessionToAbandon: session,
          },
        });
      }
      return null;
    });
  }, [dispatch, userId]);

  const commands = useMemo(() => ({
    start: cmdStart,
    pause: cmdPause,
    resume: cmdResume,
    setPauseReason: cmdSetPauseReason,
    skipBreak: cmdSkipBreak,
    stop: cmdStop,
    discard: cmdDiscard,
    reset: cmdReset,
    setTitle: cmdSetTitle,
    setTodos: cmdSetTodos,
    retryComplete: cmdRetryComplete,
    forceSave: cmdForceSave,
    checkpoint: triggerCheckpoint,
    getElapsed: cmdGetElapsed,
    syncNavigationContext: cmdSyncNavigationContext,
    startWithContext: cmdStartWithContext,
    resolveSessionPrompt: cmdResolveSessionPrompt,
  }), [
    cmdStart,
    cmdPause,
    cmdResume,
    cmdSetPauseReason,
    cmdSkipBreak,
    cmdStop,
    cmdDiscard,
    cmdReset,
    cmdSetTitle,
    cmdSetTodos,
    cmdRetryComplete,
    cmdForceSave,
    triggerCheckpoint,
    cmdGetElapsed,
    cmdSyncNavigationContext,
    cmdStartWithContext,
    cmdResolveSessionPrompt,
  ]);

  // Derived helpers
  const currentSegment = runtimeState.segments[runtimeState.segmentIndex] ?? null;

  return useMemo(() => ({
    // Full runtime state
    state: runtimeState,

    // Convenience flags / derived values
    phase: runtimeState.phase,
    sessionId: runtimeState.sessionId,
    sessionTitle: runtimeState.sessionTitle,
    isScheduled: runtimeState.isScheduled,
    taskIds: runtimeState.taskIds,
    segments: runtimeState.segments,
    segmentIndex: runtimeState.segmentIndex,
    currentSegment,
    todos: runtimeState.todos,
    saveStatus: runtimeState.saveStatus,
    completionError: runtimeState.completionError,
    sessionStats: runtimeState.sessionStats,
    isRunning: runtimeState.phase === PHASES.RUNNING,
    isPaused: runtimeState.phase === PHASES.PAUSED,
    isIdle: runtimeState.phase === PHASES.IDLE,
    isCompleted: runtimeState.phase === PHASES.COMPLETED,
    isCompleting: runtimeState.phase === PHASES.COMPLETING,

    // Active session conflict/recovery prompt
    pendingSessionPrompt,

    // Timer ref (for display hook)
    timerRef,

    // Commands
    commands,
    dispatch,
  }), [runtimeState, currentSegment, pendingSessionPrompt, commands, dispatch]);
}

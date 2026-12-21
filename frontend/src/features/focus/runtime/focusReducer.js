
import { PHASES, EVENTS, EFFECTS } from './constants.js';
import {
  normaliseSegments,
  findCurrentSegmentIndex,
  findOpenPauseEvent,
} from './segmentUtils.js';

export const INITIAL_STATE = {
  phase: PHASES.IDLE,

  // Session identity
  sessionId: null,
  sessionTitle: 'Untitled Work',
  isScheduled: false,
  scheduleBlockId: null,
  plannedDuration: 25 * 60,  // seconds
  taskIds: [],
  sessionType: 'quick',
  source: null, // ['today', 'planner', 'timeline', null]
  routineOccurrenceId: null,
  routineStepOccurrenceId: null,
  routineTitle: null,
  routineStepTitle: null,
  scheduleSnapshot: null,

  // Segments
  segments: [],
  segmentIndex: 0,

  // Pause tracking
  pauseStartedAt: null, // wall-clock ms — set on PAUSE, cleared on RESUME
  pauseEvents: [], // complete pause records
  // Recovery-induced pause tracking (separate from user pauseEvents/pauseCount)
  recoveryPause: null, // { segmentIndex, frozenAtMs, closedGaps } | null

  // Stats
  sessionStats: {
    pauseCount: 0,
    totalPauseDuration: 0,
    focusSegmentsCompleted: 0,
    breakSegmentsCompleted: 0,
    interruptions: 0,
  },

  todos: [],
  recoveredTaskSnapshots: [],
  backendCreated: false,
  checkpointRevision: 0,

  // UI feedback
  saveStatus: 'idle', // ['idle', 'saving', 'saved', 'error']
  completionError: null,
  completionType: null, // ['completed', 'abandoned', null]
};

// Helper Methods 

/** Mark segment at index i as started (only sets startedAt the first time). */
function markSegmentStarted(segments, index, startedAtIso) {
  return segments.map((seg, i) => {
    if (i !== index || seg.startedAt) return seg;
    return { ...seg, startedAt: startedAtIso };
  });
}

/** Mark segment at index i as complete. */
function markSegmentCompleted(segments, index, completedAtIso) {
  return segments.map((seg, i) => {
    if (i !== index) return seg;
    return {
      ...seg,
      completedAt: completedAtIso,
      elapsedAtPause: seg.totalDuration,
      duration: seg.totalDuration,
    };
  });
}

/** Snap segment elapsed-at-pause for the current index. */
function snapshotElapsed(segments, index, elapsedSeconds) {
  return segments.map((seg, i) => {
    if (i !== index) return seg;
    return {
      ...seg,
      elapsedAtPause: elapsedSeconds,
      duration: elapsedSeconds, // backend compat
    };
  });
}

/** Update sessionStats for a completed segment. */
function updateStatsForCompletion(stats, segType) {
  return {
    ...stats,
    focusSegmentsCompleted:
      segType === 'focus' ? stats.focusSegmentsCompleted + 1 : stats.focusSegmentsCompleted,
    breakSegmentsCompleted:
      segType === 'break' ? stats.breakSegmentsCompleted + 1 : stats.breakSegmentsCompleted,
  };
}

// Transition 

/**
 * Pure state transition function.
 *
 * @param {object}  state   – Current runtime state
 * @param {object}  event   – { type: EVENTS.*, payload?: object }
 * @returns {{ state: object, effects: object[] }}
 */
export function transition(state, event) {
  const { type, payload = {} } = event;

  switch (type) {
    // Bootstrap
    case EVENTS.MOUNT: {
      if (state.phase !== PHASES.IDLE) return noChange(state);
      return {
        state: { ...state, phase: PHASES.LOADING },
        effects: [{ type: EFFECTS.FETCH_ACTIVE_SESSION }],
      };
    }

    case EVENTS.SESSION_LOADED: {
      // payload: { session }
      // The backend session becomes the single source of truth.
      const { session } = payload;
      if (!session || session.status === 'completed' || session.status === 'abandoned' || session.status === 'skipped') {
        return {
          state: { ...INITIAL_STATE, phase: PHASES.IDLE },
          effects: [],
        };
      }

      const rawSegments = session.sessionSegments || [];
      const pauseEvents = Array.isArray(session.pauseEvents) ? session.pauseEvents : [];
      const safeRecoveredAtMs = Number.isFinite(payload.recoveredAtMs)
        ? payload.recoveredAtMs
        : Date.now();
      const preliminarySegs = normaliseSegments(rawSegments, pauseEvents, safeRecoveredAtMs);
      const preliminaryComplete =
        preliminarySegs.length > 0 && preliminarySegs.every((s) => s.completedAt);
      if (preliminaryComplete) {
        return {
          state: { ...INITIAL_STATE, phase: PHASES.IDLE },
          effects: [],
        };
      }

      const segmentIndex = findCurrentSegmentIndex(preliminarySegs);
      const targetRawSeg = preliminarySegs[segmentIndex];
      const openPause = findOpenPauseEvent(pauseEvents);
      const restoredPauseStartedAt =
        openPause && openPause.startMs !== null ? openPause.startMs : null;

      // Validate incoming recoveryState against current segment and any newer user pauses
      const incomingRec = payload.recoveryState || null;
      const latestPauseActivityMs = pauseEvents.reduce((maxMs, pe) => {
        const sMs = pe?.startTime ? Date.parse(pe.startTime) : NaN;
        const eMs = pe?.endTime ? Date.parse(pe.endTime) : NaN;
        let next = maxMs;
        if (Number.isFinite(sMs) && sMs > next) next = sMs;
        if (Number.isFinite(eMs) && eMs > next) next = eMs;
        return next;
      }, 0);
      const incomingValidForSegment =
        incomingRec &&
        incomingRec.segmentIndex === segmentIndex &&
        (!incomingRec.frozenAtMs || latestPauseActivityMs <= incomingRec.frozenAtMs);

      const effectiveRecoveryPause = incomingValidForSegment
        ? {
            segmentIndex,
            frozenAtMs: Number.isFinite(incomingRec.frozenAtMs) ? incomingRec.frozenAtMs : null,
            closedGaps: Array.isArray(incomingRec.closedGaps) ? incomingRec.closedGaps : [],
          }
        : null;

      const segments = normaliseSegments(
        rawSegments,
        pauseEvents,
        safeRecoveredAtMs,
        effectiveRecoveryPause
      );

      // Distinguish recovery-induced pause from user pauses:
      // if segment had started and has no open user pause, record/preserve a recovery freeze timestamp
      // without adding any entry to pauseEvents or pauseCount.
      let nextRecoveryPause = null;
      if (targetRawSeg?.startedAt) {
        if (openPause) {
          nextRecoveryPause = effectiveRecoveryPause?.closedGaps?.length
            ? {
                segmentIndex,
                frozenAtMs: null,
                closedGaps: effectiveRecoveryPause.closedGaps,
              }
            : null;
        } else {
          const preservedFreezeMs =
            effectiveRecoveryPause?.frozenAtMs &&
            Number.isFinite(effectiveRecoveryPause.frozenAtMs)
              ? effectiveRecoveryPause.frozenAtMs
              : safeRecoveredAtMs;
          nextRecoveryPause = {
            segmentIndex,
            frozenAtMs: preservedFreezeMs,
            closedGaps: effectiveRecoveryPause?.closedGaps || [],
          };
        }
      }

      return {
        state: {
          ...state,
          phase: PHASES.PAUSED,   // always load as paused (user must resume)
          sessionId: session.sessionId,
          sessionTitle: session.title || 'Untitled Work',
          isScheduled: !!session.scheduleBlockId,
          scheduleBlockId: session.scheduleBlockId || null,
          plannedDuration: session.plannedDuration || state.plannedDuration,
          segments,
          segmentIndex,
          taskIds: session.taskIds || [],
          sessionType: session.sessionType || 'quick',
          source:
            session.source ||
            (session.scheduleBlockId
              ? 'timeline'
              : session.routineStepOccurrenceId
                ? 'today'
                : null),
          scheduleSnapshot: session.scheduleSnapshot || null,
          routineOccurrenceId: session.routineOccurrenceId || null,
          routineStepOccurrenceId: session.routineStepOccurrenceId || null,
          routineTitle: session.routineTitle || null,
          routineStepTitle: session.routineStepTitle || null,
          // Do not populate todos from backend snapshot (hardcoded "Completed" status);
          // useFocusTasks hydrates authoritative live statuses via /api/task.
          todos: [],
          recoveredTaskSnapshots:
            Array.isArray(session.tasks) && session.tasks.length > 0
              ? session.tasks
              : Array.isArray(session.todos)
              ? session.todos
              : [],
          pauseEvents,
          sessionStats: session.sessionStats
            ? { ...INITIAL_STATE.sessionStats, ...session.sessionStats }
            : state.sessionStats,
          backendCreated: true,
          checkpointRevision: session.checkpointRevision || 0,
          completionError: null,
          pauseStartedAt: restoredPauseStartedAt,
          recoveryPause: nextRecoveryPause,
        },
        effects: [],
      };
    }

    case EVENTS.NO_SESSION: {
      const incomingContext = payload?.context || {};
      const isDifferentTask = Boolean(
        (incomingContext.title && incomingContext.title !== state.sessionTitle) ||
        (incomingContext.scheduleBlockId && incomingContext.scheduleBlockId !== state.scheduleBlockId) ||
        (incomingContext.taskIds?.length && JSON.stringify(incomingContext.taskIds) !== JSON.stringify(state.taskIds)) ||
        (incomingContext.routineStepOccurrenceId && incomingContext.routineStepOccurrenceId !== state.routineStepOccurrenceId)
      );
      const hasExplicitNewTask = Boolean(
        incomingContext.source &&
        (incomingContext.title || incomingContext.taskIds?.length || incomingContext.routineStepOccurrenceId) &&
        isDifferentTask
      );

      // Guard: Never reset an in-flight RUNNING or COMPLETING session due to late async bootstrap
      if (state.phase === PHASES.RUNNING || state.phase === PHASES.COMPLETING) {
        return noChange(state);
      }

      // Guard: If PAUSED and there is NO explicit new task switch, preserve the paused session
      if (state.phase === PHASES.PAUSED && !hasExplicitNewTask) {
        return noChange(state);
      }

      // payload: { context } - navigation context from entry point
      // No active backend session. Prepare runtime from context.
      const {
        taskIds = [],
        scheduleBlockId = null,
        title = 'Untitled Work',
        source = null,
        plannedDuration = 25 * 60,
        sessionId = null,
        routineOccurrenceId = null,
        routineStepOccurrenceId = null,
        routineTitle = null,
        routineStepTitle = null,
        startTime = null,
        endTime = null,
      } = payload.context || {};

      const effects = [];
      const sessionToAbandon =
        payload?.existingSessionToAbandon?.sessionId ||
        (state.backendCreated ? state.sessionId : null);
      if (sessionToAbandon) {
        effects.push({
          type: EFFECTS.PATCH_ABANDON,
          payload: { sessionId: sessionToAbandon },
        });
      }
      if (state.phase === PHASES.RUNNING || state.phase === PHASES.PAUSED) {
        effects.push({ type: EFFECTS.STOP_TIMER });
      }

      return {
        state: {
          ...INITIAL_STATE,
          phase: PHASES.IDLE,
          sessionId,
          sessionTitle: title,
          isScheduled: !!scheduleBlockId,
          scheduleBlockId: scheduleBlockId || null,
          plannedDuration,
          taskIds,
          sessionType: taskIds.length > 0 ? 'task' : 'quick',
          routineOccurrenceId,
          routineStepOccurrenceId,
          routineTitle,
          routineStepTitle,
          scheduleSnapshot:
            startTime || endTime
              ? { startTime: startTime || null, endTime: endTime || null }
              : null,
          source,
          backendCreated: false,
          segments: [],        // segments created by hook before START
          completionError: null,
          todos: [],
          recoveredTaskSnapshots: [],
          pauseEvents: [],
          pauseStartedAt: null,
          sessionStats: { ...INITIAL_STATE.sessionStats },
          segmentIndex: 0,
        },
        effects,
      };
    }

    case EVENTS.LOAD_FAILED: {
      // Fall back to IDLE so the user can start a fresh session.
      return {
        state: { ...state, phase: PHASES.IDLE },
        effects: [],
      };
    }

    // Session created callback
    case EVENTS.SESSION_CREATED: {
      // payload: { sessionId? } - called by effect executor after POST resolves
      const sid = payload.sessionId || state.sessionId;
      return {
        state: { ...state, backendCreated: true, sessionId: sid },
        effects: [],
      };
    }

    // User controls
    case EVENTS.START: {
      // Allowed from IDLE or READY
      if (state.phase !== PHASES.IDLE && state.phase !== PHASES.READY) {
        return noChange(state);
      }

      // payload: { segments, startedAtIso, plannedDuration? }
      // In READY (e.g. manual break start or auto-start focus), preserve existing segments.
      // Only initialize fresh segments when starting from IDLE.
      const { segments: newSegments, startedAtIso, plannedDuration } = payload;
      const isReadyStart = state.phase === PHASES.READY && state.segments.length > 0;
      const resolvedSegments = isReadyStart
        ? state.segments
        : (newSegments || state.segments);
      const resolvedPlannedDuration =
        !isReadyStart &&
        typeof plannedDuration === 'number' &&
        Number.isFinite(plannedDuration) &&
        plannedDuration > 0
          ? plannedDuration
          : state.plannedDuration;

      // Mark the current segment as started (idempotent — won't overwrite)
      const segments = markSegmentStarted(
        resolvedSegments,
        state.segmentIndex,
        startedAtIso,
      );

      const effects = [];
      if (!state.backendCreated) {
        effects.push({ type: EFFECTS.POST_SESSION });
      }
      effects.push({ type: EFFECTS.START_TIMER, payload: { segmentIndex: state.segmentIndex } });

      return {
        state: { ...state, phase: PHASES.RUNNING, segments, plannedDuration: resolvedPlannedDuration },
        effects,
      };
    }

    case EVENTS.PAUSE: {
      if (state.phase !== PHASES.RUNNING) return noChange(state);

      // payload: { pausedAtMs, elapsedSeconds, reason? }
      const { pausedAtMs, elapsedSeconds, reason } = payload;
      const normalizedReason =
        typeof reason === 'string' && reason.trim()
          ? reason.trim().slice(0, 100)
          : 'Manual Pause';

      const pauseEvent = {
        id: `p_${pausedAtMs}`,
        startTime: new Date(pausedAtMs).toISOString(),
        endTime: null,
        duration: 0,
        reason: normalizedReason,
      };

      const segments = snapshotElapsed(
        state.segments,
        state.segmentIndex,
        elapsedSeconds,
      );

      return {
        state: {
          ...state,
          phase: PHASES.PAUSED,
          segments,
          pauseStartedAt: pausedAtMs,
          pauseEvents: [...state.pauseEvents, pauseEvent],
          sessionStats: {
            ...state.sessionStats,
            pauseCount: state.sessionStats.pauseCount + 1,
          },
        },
        effects: [
          { type: EFFECTS.STOP_TIMER },
          {
            type: EFFECTS.PATCH_PAUSE,
            payload: {
              sessionId: state.sessionId,
              segmentIndex: state.segmentIndex,
              elapsedSeconds,
              pausedAtMs,
              pauseEvents: [...state.pauseEvents, pauseEvent],
            },
          },
        ],
      };
    }

    case EVENTS.RESUME: {
      if (state.phase !== PHASES.PAUSED) return noChange(state);

      // payload: { resumedAtMs }
      const { resumedAtMs } = payload;

      // Close the most recent open pause event
      const pauseDuration = state.pauseStartedAt
        ? Math.floor((resumedAtMs - state.pauseStartedAt) / 1000)
        : 0;

      const pauseEvents = state.pauseEvents.map((pe, i) => {
        if (i !== state.pauseEvents.length - 1 || pe.endTime) return pe;
        return {
          ...pe,
          endTime: new Date(resumedAtMs).toISOString(),
          duration: pauseDuration,
        };
      });

      // Fold any recovery-induced pause window into closedGaps without touching user pauseEvents
      let nextRecoveryPause = state.recoveryPause;
      if (
        state.recoveryPause &&
        state.recoveryPause.segmentIndex === state.segmentIndex &&
        Number.isFinite(state.recoveryPause.frozenAtMs)
      ) {
        const prevGaps = Array.isArray(state.recoveryPause.closedGaps)
          ? state.recoveryPause.closedGaps
          : [];
        const closedGaps =
          resumedAtMs > state.recoveryPause.frozenAtMs
            ? [...prevGaps, [state.recoveryPause.frozenAtMs, resumedAtMs]]
            : prevGaps;
        nextRecoveryPause = {
          segmentIndex: state.segmentIndex,
          frozenAtMs: null,
          closedGaps,
        };
      }

      return {
        state: {
          ...state,
          phase: PHASES.RUNNING,
          pauseStartedAt: null,
          pauseEvents,
          recoveryPause: nextRecoveryPause,
          sessionStats: {
            ...state.sessionStats,
            totalPauseDuration: state.sessionStats.totalPauseDuration + pauseDuration,
          },
        },
        effects: [
          { type: EFFECTS.START_TIMER, payload: { segmentIndex: state.segmentIndex } },
          { type: EFFECTS.PATCH_RESUME, payload: { pauseEvents, pauseDuration } },
        ],
      };
    }

    case EVENTS.SET_PAUSE_REASON: {
      if (state.phase !== PHASES.PAUSED || state.pauseEvents.length === 0) {
        return noChange(state);
      }

      const rawReason = typeof payload?.reason === 'string' ? payload.reason.trim() : '';
      if (!rawReason) return noChange(state);
      const nextReason = rawReason.slice(0, 100);

      let targetIdx = -1;
      for (let i = state.pauseEvents.length - 1; i >= 0; i -= 1) {
        if (!state.pauseEvents[i]?.endTime) {
          targetIdx = i;
          break;
        }
      }
      if (targetIdx < 0) {
        targetIdx = state.pauseEvents.length - 1;
      }

      const existing = state.pauseEvents[targetIdx];
      if (!existing || existing.reason === nextReason) {
        return noChange(state);
      }

      const pauseEvents = state.pauseEvents.map((pe, idx) =>
        idx === targetIdx ? { ...pe, reason: nextReason } : pe
      );

      const effects = [];
      if (state.sessionId && state.backendCreated) {
        effects.push({
          type: EFFECTS.PATCH_PAUSE_REASON,
          payload: {
            sessionId: state.sessionId,
            pauseEvents,
          },
        });
      }

      return {
        state: {
          ...state,
          pauseEvents,
        },
        effects,
      };
    }

    case EVENTS.SKIP_BREAK: {
      // Valid only during an uncompleted break segment in READY, RUNNING, or PAUSED
      if (
        state.phase !== PHASES.READY &&
        state.phase !== PHASES.RUNNING &&
        state.phase !== PHASES.PAUSED
      ) {
        return noChange(state);
      }

      if (
        payload.expectedSegmentIndex !== undefined &&
        payload.expectedSegmentIndex !== state.segmentIndex
      ) {
        return noChange(state);
      }

      const seg = state.segments[state.segmentIndex];
      if (!seg || seg.type !== 'break' || seg.completedAt) return noChange(state);

      // payload: { skippedAtIso, skippedAtMs?, elapsedSeconds? }
      const rawSkippedAtIso = payload.skippedAtIso || new Date().toISOString();
      const parsedSkippedMs = Number.isFinite(payload.skippedAtMs)
        ? payload.skippedAtMs
        : Date.parse(rawSkippedAtIso);
      const safeSkippedMs = Number.isFinite(parsedSkippedMs) ? parsedSkippedMs : Date.now();
      const skippedAtIso =
        typeof payload.skippedAtIso === 'string' && payload.skippedAtIso
          ? payload.skippedAtIso
          : new Date(safeSkippedMs).toISOString();

      const rawElapsed =
        payload.elapsedSeconds !== undefined
          ? Number(payload.elapsedSeconds)
          : (seg.elapsedAtPause ?? seg.duration ?? 0);
      const baseElapsed = Math.max(
        seg.elapsedAtPause ?? 0,
        Number.isFinite(rawElapsed) ? Math.max(0, Math.floor(rawElapsed)) : 0
      );
      const actualBreakSeconds =
        seg.totalDuration > 0 ? Math.min(baseElapsed, seg.totalDuration) : baseElapsed;

      const segments = state.segments.map((item, idx) => {
        if (idx !== state.segmentIndex) return item;
        return {
          ...item,
          completedAt: skippedAtIso,
          elapsedAtPause: actualBreakSeconds,
          duration: actualBreakSeconds,
        };
      });

      // If skipped while paused, close any open pause event cleanly
      let nextPauseEvents = state.pauseEvents;
      let nextPauseStartedAt = state.pauseStartedAt;
      let nextSessionStats = state.sessionStats;
      if (state.phase === PHASES.PAUSED) {
        const closedPauseDuration = state.pauseStartedAt
          ? Math.max(0, Math.floor((safeSkippedMs - state.pauseStartedAt) / 1000))
          : 0;
        let closedAny = false;
        nextPauseEvents = state.pauseEvents.map((pe, i) => {
          if (i !== state.pauseEvents.length - 1 || pe.endTime) return pe;
          closedAny = true;
          const pStartMs = pe.startTime ? Date.parse(pe.startTime) : NaN;
          const dur =
            closedPauseDuration > 0 || !Number.isFinite(pStartMs)
              ? closedPauseDuration
              : Math.max(0, Math.floor((safeSkippedMs - pStartMs) / 1000));
          return {
            ...pe,
            endTime: skippedAtIso,
            duration: dur,
          };
        });
        if (closedAny) {
          const addedDur = nextPauseEvents[nextPauseEvents.length - 1]?.duration || 0;
          nextSessionStats = {
            ...state.sessionStats,
            totalPauseDuration: state.sessionStats.totalPauseDuration + addedDur,
          };
        }
        nextPauseStartedAt = null;
      }

      let nextIndex = state.segmentIndex + 1;
      while (nextIndex < segments.length && segments[nextIndex]?.completedAt) {
        nextIndex += 1;
      }
      const isLast = nextIndex >= segments.length;

      const effects = [];
      if (state.phase === PHASES.RUNNING || state.phase === PHASES.PAUSED) {
        effects.push({ type: EFFECTS.STOP_TIMER });
      }
      if (state.sessionId && state.backendCreated) {
        effects.push({
          type: EFFECTS.PATCH_SEGMENT_COMPLETE,
          payload: {
            sessionId: state.sessionId,
            segmentIndex: state.segmentIndex,
            segment: segments[state.segmentIndex],
          },
        });
      }

      if (isLast) {
        if (state.sessionId && state.backendCreated) {
          effects.push({
            type: EFFECTS.PATCH_COMPLETE,
            payload: {
              sessionId: state.sessionId,
              segments,
              pauseEvents: nextPauseEvents,
              sessionStats: nextSessionStats,
            },
          });
        }
        return {
          state: {
            ...state,
            phase: PHASES.COMPLETING,
            completionType: 'completed',
            segments,
            pauseEvents: nextPauseEvents,
            pauseStartedAt: nextPauseStartedAt,
            sessionStats: nextSessionStats,
          },
          effects,
        };
      }

      return {
        state: {
          ...state,
          phase: PHASES.READY,
          segments,
          segmentIndex: nextIndex,
          pauseEvents: nextPauseEvents,
          pauseStartedAt: nextPauseStartedAt,
          recoveryPause: null,
          sessionStats: nextSessionStats,
        },
        effects,
      };
    }

    // Timer boundary
    case EVENTS.SEGMENT_COMPLETE: {
      // Guard: only fire from RUNNING, and only once per segment
      if (state.phase !== PHASES.RUNNING) return noChange(state);

      const currentSeg = state.segments[state.segmentIndex];
      if (!currentSeg || currentSeg.completedAt) return noChange(state); // idempotency guard

      // payload: { completedAtIso }
      const { completedAtIso } = payload;

      const segments = markSegmentCompleted(state.segments, state.segmentIndex, completedAtIso);
      const isLast = state.segmentIndex >= state.segments.length - 1;
      const sessionStats = updateStatsForCompletion(state.sessionStats, currentSeg.type);

      if (isLast) {
        // → COMPLETING: await backend confirmation before declaring done
        return {
          state: {
            ...state,
            phase: PHASES.COMPLETING,
            completionType: 'completed',
            segments,
            sessionStats,
          },
          effects: [
            { type: EFFECTS.STOP_TIMER },
            {
              type: EFFECTS.PATCH_SEGMENT_COMPLETE,
              payload: {
                sessionId: state.sessionId,
                segmentIndex: state.segmentIndex,
                segment: segments[state.segmentIndex],
              },
            },
            {
              type: EFFECTS.PATCH_COMPLETE,
              payload: {
                sessionId: state.sessionId,
                segments,
                pauseEvents: state.pauseEvents,
                sessionStats,
              },
            },
            {
              type: EFFECTS.PLAY_SOUND,
              payload: {
                event: 'session_complete',
                segType: currentSeg.type,
                sessionId: state.sessionId,
                segmentIndex: state.segmentIndex,
                completedAtIso,
              },
            },
          ],
        };
      }

      // Non-final: advance to next segment
      const nextIndex = state.segmentIndex + 1;

      return {
        state: {
          ...state,
          phase: PHASES.READY,
          segments,
          segmentIndex: nextIndex,
          recoveryPause: null,
          sessionStats,
        },
        effects: [
          { type: EFFECTS.STOP_TIMER },
          {
            type: EFFECTS.PATCH_SEGMENT_COMPLETE,
            payload: {
              sessionId: state.sessionId,
              segmentIndex: state.segmentIndex,
              segment: segments[state.segmentIndex],
            },
          },
          {
            type: EFFECTS.PLAY_SOUND,
            payload: {
              event: 'segment_complete',
              segType: currentSeg.type,
              sessionId: state.sessionId,
              segmentIndex: state.segmentIndex,
              completedAtIso,
            },
          },
        ],
      };
    }

    // Completion responses
    case EVENTS.COMPLETE_CONFIRMED: {
      if (state.phase !== PHASES.COMPLETING) return noChange(state);
      return {
        state: { ...state, phase: PHASES.COMPLETED, completionError: null },
        effects: [],
      };
    }

    case EVENTS.COMPLETE_FAILED: {
      if (state.phase !== PHASES.COMPLETING) return noChange(state);
      const { error } = payload;
      return {
        state: { ...state, completionError: error?.message || 'Completion failed' },
        effects: [],
      };
    }

    // Stop / Discard / Reset
    case EVENTS.DISCARD: {
      if (state.phase !== PHASES.RUNNING && state.phase !== PHASES.PAUSED) {
        return noChange(state);
      }

      const { elapsedSeconds = 0 } = payload;
      const segments = snapshotElapsed(
        state.segments,
        state.segmentIndex,
        elapsedSeconds
      );

      const effects = [{ type: EFFECTS.STOP_TIMER }];

      if (state.sessionId && state.backendCreated) {
        effects.push({
          type: EFFECTS.PATCH_ABANDON,
          payload: {
            sessionId: state.sessionId,
            segmentIndex: state.segmentIndex,
            elapsedSeconds,
            segments,
            pauseEvents: state.pauseEvents,
            sessionStats: state.sessionStats,
          },
        });
      }

      return {
        state: {
          ...state,
          phase: PHASES.COMPLETED,
          completionType: 'abandoned',
          segments,
        },
        effects,
      };
    }

    case EVENTS.STOP: {
      const effects = [{ type: EFFECTS.STOP_TIMER }];
      if (state.sessionId && state.backendCreated && state.phase !== PHASES.COMPLETED) {
        effects.push({
          type: EFFECTS.PATCH_ABANDON,
          payload: {
            sessionId: state.sessionId,
            segments: state.segments,
            pauseEvents: state.pauseEvents,
            sessionStats: state.sessionStats,
          },
        });
      }
      return {
        state: { ...INITIAL_STATE },
        effects,
      };
    }

    case EVENTS.RESET: {
      const effects = [{ type: EFFECTS.RESET_TIMER }];
      if (state.sessionId && state.backendCreated) {
        effects.push({
          type: EFFECTS.PATCH_ABANDON,
          payload: {
            sessionId: state.sessionId,
            segments: state.segments,
            pauseEvents: state.pauseEvents,
            sessionStats: state.sessionStats,
          },
        });
      }
      return {
        state: { ...INITIAL_STATE },
        effects,
      };
    }

    // Data mutations
    case EVENTS.SET_TITLE: {
      const { title } = payload;
      const effects = state.backendCreated
        ? [{ type: EFFECTS.PATCH_TITLE, payload: { title } }]
        : [];
      return {
        state: { ...state, sessionTitle: title },
        effects,
      };
    }

    case EVENTS.SET_TODOS: {
      const nextTodos =
        typeof payload.todos === 'function'
          ? payload.todos(state.todos)
          : Array.isArray(payload.todos)
          ? payload.todos
          : state.todos;
      return {
        state: { ...state, todos: nextTodos },
        effects: [],
      };
    }

    // Internal feedback
    case EVENTS.SAVE_STATUS: {
      const { status } = payload;
      return {
        state: { ...state, saveStatus: status },
        effects: [],
      };
    }

    default:
      return noChange(state);
  }
}

// Utility 
function noChange(state) {
  return { state, effects: [] };
}

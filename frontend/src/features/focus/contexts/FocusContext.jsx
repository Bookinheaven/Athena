import React, { createContext, useContext, useCallback, useMemo, useState, useEffect, useRef } from 'react';
import { useAuth } from '@contexts/AuthContext';
import { useFocusSettings } from '../hooks/useFocusSettings.js';
import { useFocusRuntime } from '../hooks/useFocusRuntime.js';
import { PHASES } from '../runtime/constants.js';
import sessionService from '@services/sessionService.js';
import { APP_EVENTS } from '@/config/events';
import {
  createTransitionFeedbackController,
  getBrowserNotificationsEnabled,
} from '../utils/transitionFeedback.js';

const FocusContext = createContext(null);
const FocusActionsContext = createContext(null);

export function FocusProvider({ children, initialContext }) {
  const { user } = useAuth();
  const userId = user?.id;

  const { settings, setSetting, saveSettingsToBackend, resetSettings } = useFocusSettings(userId);
  const feedbackControllerRef = useRef(null);
  if (!feedbackControllerRef.current) {
    feedbackControllerRef.current = createTransitionFeedbackController();
  }
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const sessionTitleRef = useRef('');

  const handleSoundEvent = useCallback((payload = {}) => {
    const activeSettings = settingsRef.current || {};
    feedbackControllerRef.current?.handleTransition(
      {
        ...payload,
        sessionTitle: payload.sessionTitle ?? sessionTitleRef.current,
      },
      {
        isSoundEnabled: activeSettings.isSoundEnabled,
        soundOnTransition: activeSettings.soundOnTransition,
        browserNotifications: getBrowserNotificationsEnabled(userIdRef.current),
      }
    );
  }, []);

  const runtime = useFocusRuntime({
    context: initialContext,
    settings,
    onSoundEvent: handleSoundEvent,
    userId,
  });
  sessionTitleRef.current = runtime.sessionTitle;

  useEffect(() => {
    if (runtime.phase === PHASES.IDLE) {
      feedbackControllerRef.current?.reset();
    }
  }, [runtime.phase]);

  const modifySettings = useCallback(
    async (changed) => {
      for (const [k, v] of Object.entries(changed)) {
        setSetting(k, v);
      }
      return await saveSettingsToBackend(changed);
    },
    [setSetting, saveSettingsToBackend]
  );

  // Persistent Session Review State
  const [sessionReview, setSessionReview] = useState({
    mood: null,
    focus: null,
    distractions: '',
    taskOutcome: null,
    taskOutcomes: {},
    routineStepOutcome: null,
  });
  const [isSubmittingReview, setIsSubmittingReview] = useState(false);
  const [reviewError, setReviewError] = useState(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  // Clear review state when transitioning to IDLE or a new active session
  const lastSessionIdRef = useRef(runtime.sessionId);
  useEffect(() => {
    if (runtime.sessionId !== lastSessionIdRef.current || runtime.phase === PHASES.IDLE) {
      lastSessionIdRef.current = runtime.sessionId;
      if (runtime.phase === PHASES.IDLE || runtime.phase === PHASES.RUNNING) {
        setSessionReview({ mood: null, focus: null, distractions: '', taskOutcome: null, taskOutcomes: {}, routineStepOutcome: null });
        setIsSubmittingReview(false);
        setReviewError(null);
      }
    }
  }, [runtime.sessionId, runtime.phase]);

  const updateReview = useCallback((field, value) => {
    setReviewError(null);
    setSessionReview((p) => ({ ...p, [field]: value }));
  }, []);

  const toggleReviewDistraction = useCallback((distraction) => {
    setReviewError(null);
    setSessionReview((p) => {
      const current = (p.distractions || '')
        .split(',')
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean);
      const lower = distraction.toLowerCase();
      const updated = current.includes(lower)
        ? current.filter((d) => d !== lower)
        : [...current, distraction];
      return { ...p, distractions: updated.join(', ') };
    });
  }, []);

  const sessionReviewRef = useRef(sessionReview);
  sessionReviewRef.current = sessionReview;
  const isSubmittingReviewRef = useRef(isSubmittingReview);
  isSubmittingReviewRef.current = isSubmittingReview;
  const runtimeRef = useRef(runtime);
  runtimeRef.current = runtime;

  const submitSessionReview = useCallback(async () => {
    if (isSubmittingReviewRef.current) return { success: false, duplicate: true };
    isSubmittingReviewRef.current = true;
    setIsSubmittingReview(true);
    setReviewError(null);
    const activeRuntime = runtimeRef.current;
    const activeReview = sessionReviewRef.current;
    try {
      await activeRuntime.commands.forceSave();
      if (activeRuntime.sessionId) {
        await sessionService.sessionFeedback({
          sessionId: activeRuntime.sessionId,
          feedback: activeReview,
        });
        try {
          window.dispatchEvent(
            new CustomEvent(APP_EVENTS.TASKS_CHANGED, {
              detail: {
                taskOutcome: activeReview.taskOutcome,
                taskOutcomes: activeReview.taskOutcomes,
              },
            })
          );
          window.dispatchEvent(
            new CustomEvent(APP_EVENTS.ROUTINES_CHANGED, {
              detail: {
                routineStepOutcome: activeReview.routineStepOutcome || activeReview.taskOutcome,
              },
            })
          );
        } catch {
          // Ignore CustomEvent dispatch errors in non-browser environments
        }
      }
      activeRuntime.commands.stop();
      if (isMountedRef.current) {
        setSessionReview({ mood: null, focus: null, distractions: '', taskOutcome: null, taskOutcomes: {}, routineStepOutcome: null });
        setReviewError(null);
      }
      return { success: true };
    } catch (err) {
      console.error('[FocusContext] Feedback save failed:', err);
      if (isMountedRef.current) {
        setReviewError(
          err?.message || 'Unable to save your reflection right now. Your inputs are preserved—please retry.'
        );
      }
      return { success: false, error: err };
    } finally {
      isSubmittingReviewRef.current = false;
      if (isMountedRef.current) {
        setIsSubmittingReview(false);
      }
    }
  }, []);

  const actionsValue = useMemo(
    () => ({
      commands: runtime.commands,
      setSetting,
      saveSettingsToBackend,
      resetSettings,
      modifySettings,
      setSessionReview,
      updateReview,
      toggleReviewDistraction,
      submitSessionReview,
    }),
    [
      runtime.commands,
      setSetting,
      saveSettingsToBackend,
      resetSettings,
      modifySettings,
      updateReview,
      toggleReviewDistraction,
      submitSessionReview,
    ]
  );

  const value = useMemo(
    () => ({
      runtime,
      settings,
      setSetting,
      saveSettingsToBackend,
      resetSettings,
      modifySettings,
      userId,
      sessionReview,
      setSessionReview,
      updateReview,
      toggleReviewDistraction,
      submitSessionReview,
      isSubmittingReview,
      reviewError,
    }),
    [
      runtime,
      settings,
      setSetting,
      saveSettingsToBackend,
      resetSettings,
      modifySettings,
      userId,
      sessionReview,
      updateReview,
      toggleReviewDistraction,
      submitSessionReview,
      isSubmittingReview,
      reviewError,
    ]
  );

  return (
    <FocusActionsContext.Provider value={actionsValue}>
      <FocusContext.Provider value={value}>
        {children}
      </FocusContext.Provider>
    </FocusActionsContext.Provider>
  );
}

export function useFocus() {
  const ctx = useContext(FocusContext);
  if (!ctx) {
    throw new Error('useFocus must be used within a FocusProvider');
  }
  return ctx;
}

export function useFocusActions() {
  const ctx = useContext(FocusActionsContext);
  if (!ctx) {
    throw new Error('useFocusActions must be used within a FocusProvider');
  }
  return ctx;
}

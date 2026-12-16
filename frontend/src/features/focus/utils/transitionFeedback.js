import { getUserScopedKey } from '../../../../services/userStateService.js';

export const SOUND_ASSETS = Object.freeze({
  focusComplete: '/focus_ended.wav',
  breakComplete: '/break_ended.wav',
});

/**
 * Returns user-scoped opt-in state for optional browser desktop notifications.
 * Stored client-side only so `/user/settings/session` strictly receives
 * backend-supported session keys.
 */
export function getBrowserNotificationsEnabled(userId) {
  if (!userId || typeof localStorage === 'undefined') return false;
  try {
    const raw = localStorage.getItem(getUserScopedKey('browserNotifications', userId));
    if (raw === null) return false;
    return JSON.parse(raw) === true;
  } catch {
    return false;
  }
}

export function setBrowserNotificationsEnabled(userId, enabled) {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(
      getUserScopedKey('browserNotifications', userId),
      JSON.stringify(Boolean(enabled))
    );
  } catch {
    // ignore storage quota / private mode failures
  }
}

export function resolveTransitionSoundAsset(event, segType) {
  if (segType === 'break') {
    return SOUND_ASSETS.breakComplete;
  }
  if (event === 'session_complete' || event === 'segment_complete') {
    return SOUND_ASSETS.focusComplete;
  }
  return SOUND_ASSETS.focusComplete;
}

export function getTransitionNotificationCopy({ event, segType, sessionTitle } = {}) {
  const cleanTitle =
    sessionTitle && sessionTitle !== 'Untitled Work' ? String(sessionTitle).trim() : '';

  if (event === 'session_complete') {
    return {
      title: 'Focus Session Complete',
      body: cleanTitle
        ? `Finished: ${cleanTitle}`
        : 'Great work — your focus session is complete.',
    };
  }

  if (segType === 'break') {
    return {
      title: 'Break Complete',
      body: cleanTitle
        ? `Ready to resume: ${cleanTitle}`
        : 'Break finished. Ready for your next focus block.',
    };
  }

  return {
    title: 'Focus Block Complete',
    body: cleanTitle
      ? `Block complete for ${cleanTitle}. Time for a short break.`
      : 'Focus block complete. Time for a short break.',
  };
}

/**
 * Plays a single HTMLAudio transition asset safely, swallowing autoplay policy
 * rejections and unsupported-environment errors so session runtime is unaffected.
 */
export function playAudioAsset(assetUrl, createAudio) {
  try {
    const factory =
      typeof createAudio === 'function'
        ? createAudio
        : typeof Audio !== 'undefined'
          ? (src) => new Audio(src)
          : null;
    if (!factory) return false;

    const audio = factory(assetUrl);
    if (!audio || typeof audio.play !== 'function') return false;

    if ('volume' in audio) {
      audio.volume = 0.7;
    }
    const result = audio.play();
    if (result && typeof result.catch === 'function') {
      result.catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Shows an optional browser Notification only when explicitly enabled AND
 * permission has already been granted. Never prompts for permission implicitly.
 */
export function showTransitionNotification(
  { event, segType, sessionTitle },
  { enabled = false, NotificationCtor } = {}
) {
  if (!enabled) return null;
  const Ctor =
    NotificationCtor ?? (typeof Notification !== 'undefined' ? Notification : null);
  if (!Ctor || Ctor.permission !== 'granted') return null;

  try {
    const copy = getTransitionNotificationCopy({ event, segType, sessionTitle });
    return new Ctor(copy.title, {
      body: copy.body,
      tag: `athena-focus-${event || 'transition'}-${segType || 'focus'}`,
    });
  } catch {
    return null;
  }
}

/**
 * Creates a transition feedback controller that deduplicates rapid or duplicate
 * segment/session completion events within an active session run.
 */
export function createTransitionFeedbackController({ createAudio, NotificationCtor } = {}) {
  const seenKeys = new Set();
  let activeSessionToken = null;

  const reset = () => {
    seenKeys.clear();
    activeSessionToken = null;
  };

  const handleTransition = (payload = {}, options = {}) => {
    const {
      event,
      segType = 'focus',
      sessionId = null,
      segmentIndex = 0,
      completedAtIso = '',
      sessionTitle = '',
    } = payload;

    const sessionToken = sessionId || 'local';
    if (activeSessionToken !== null && activeSessionToken !== sessionToken) {
      seenKeys.clear();
    }
    activeSessionToken = sessionToken;

    const dedupeKey = `${sessionToken}:${segmentIndex}:${event || 'unknown'}:${segType || 'focus'}:${completedAtIso || ''}`;
    if (seenKeys.has(dedupeKey)) {
      return { deduplicated: true, playedSound: false, notified: false };
    }
    seenKeys.add(dedupeKey);

    const {
      isSoundEnabled = true,
      soundOnTransition = true,
      browserNotifications = false,
    } = options;

    let playedSound = false;
    if (isSoundEnabled !== false && soundOnTransition !== false) {
      const assetUrl = resolveTransitionSoundAsset(event, segType);
      playedSound = playAudioAsset(assetUrl, createAudio);
    }

    let notified = false;
    if (browserNotifications) {
      const instance = showTransitionNotification(
        { event, segType, sessionTitle },
        { enabled: true, NotificationCtor }
      );
      notified = Boolean(instance);
    }

    return { deduplicated: false, playedSound, notified };
  };

  return {
    handleTransition,
    reset,
  };
}

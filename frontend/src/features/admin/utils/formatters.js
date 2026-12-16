export function formatDuration(seconds) {
  const safeSeconds = Math.max(0, Math.floor(Number(seconds) || 0));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export function formatTimestamp(timestamp) {
  if (!timestamp) return '—';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function extractNoteText(item) {
  if (!item || typeof item !== 'object') return '';
  const candidates = [item.content, item.text, item.note, item.body, item.message];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return '';
}

export function normalizeSessionNotes(rawNotes) {
  if (rawNotes == null || typeof rawNotes === 'boolean') return [];

  if (typeof rawNotes === 'number') {
    return Number.isFinite(rawNotes) ? [{ text: String(rawNotes) }] : [];
  }

  if (typeof rawNotes === 'string') {
    const trimmed = rawNotes.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        const normalizedParsed = normalizeSessionNotes(parsed);
        if (normalizedParsed.length > 0) return normalizedParsed;
        // If parsed JSON was an empty array/object literal, treat as empty notes rather than raw "[]"
        if (Array.isArray(parsed) || (parsed && typeof parsed === 'object')) {
          return [];
        }
      } catch {
        // Treat invalid JSON string as literal plain text note
      }
    }
    return [{ text: trimmed }];
  }

  if (Array.isArray(rawNotes)) {
    const normalized = [];
    for (const entry of rawNotes) {
      if (entry == null || typeof entry === 'boolean') continue;
      if (typeof entry === 'string') {
        const text = entry.trim();
        if (text) normalized.push({ text });
      } else if (typeof entry === 'number') {
        if (Number.isFinite(entry)) normalized.push({ text: String(entry) });
      } else if (typeof entry === 'object' && !Array.isArray(entry)) {
        const title = typeof entry.title === 'string' && entry.title.trim() ? entry.title.trim() : undefined;
        const text = extractNoteText(entry);
        if (text) {
          normalized.push(title ? { title, text } : { text });
        } else if (title) {
          normalized.push({ text: title });
        }
      }
    }
    return normalized;
  }

  if (typeof rawNotes === 'object') {
    const title = typeof rawNotes.title === 'string' && rawNotes.title.trim() ? rawNotes.title.trim() : undefined;
    const text = extractNoteText(rawNotes);
    if (text) return [title ? { title, text } : { text }];
    if (title) return [{ text: title }];
    return [];
  }

  return [];
}

export function normalizeSessionTodos(rawTodos) {
  let source = rawTodos;
  if (typeof rawTodos === 'string') {
    const trimmed = rawTodos.trim();
    if (!trimmed) return [];
    try {
      source = JSON.parse(trimmed);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(source)) return [];

  const result = [];
  for (const item of source) {
    if (typeof item === 'string' && item.trim()) {
      result.push({ text: item.trim(), completed: false });
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      const text =
        typeof item.text === 'string'
          ? item.text
          : typeof item.title === 'string'
          ? item.title
          : '';
      if (text.trim()) {
        result.push({
          text: text.trim(),
          completed: Boolean(item.completed),
        });
      }
    }
  }
  return result;
}

export function normalizeAdminSession(rawSession, fallbackUser = null) {
  if (!rawSession || typeof rawSession !== 'object') return null;

  const fallbackName =
    fallbackUser?.fullName || fallbackUser?.username || rawSession.userName || 'Unknown User';

  const durationSeconds =
    typeof rawSession.totalDuration === 'number' && Number.isFinite(rawSession.totalDuration)
      ? rawSession.totalDuration
      : typeof rawSession.durationSeconds === 'number' && Number.isFinite(rawSession.durationSeconds)
      ? rawSession.durationSeconds
      : ((Number(rawSession.durationMinutes ?? rawSession.totalFocusMinutes) || 0) * 60);

  return {
    ...rawSession,
    userName: rawSession.userName || fallbackName,
    title: rawSession.title || 'Focus Session',
    status: rawSession.status || (rawSession.completionType === 'abandoned' ? 'abandoned' : 'completed'),
    totalDuration: durationSeconds,
    breaksNumber: rawSession.breaksNumber ?? 0,
    focus: rawSession.focus ?? rawSession.feedback?.focusRating ?? null,
    mood: rawSession.mood ?? rawSession.feedback?.moodRating ?? null,
    distractions: rawSession.distractions ?? rawSession.feedback?.distractionsNotes ?? '',
    timestamp: rawSession.timestamp || rawSession.startedAt || rawSession.createdAt || null,
    todos: normalizeSessionTodos(rawSession.todos ?? rawSession.userData?.todos),
    notes: normalizeSessionNotes(rawSession.notes ?? rawSession.userData?.notes),
  };
}

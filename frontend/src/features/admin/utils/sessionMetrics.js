/**
 * Mutually exclusive session outcome classifier.
 * Guarantees completed + active + abandoned === total (no double-counting when
 * backend stores status='completed' with completionType='abandoned').
 */
export function getSessionOutcome(session) {
  if (!session) return 'completed';
  if (session.status === 'active') return 'active';
  if (session.status === 'abandoned' || session.completionType === 'abandoned') {
    return 'abandoned';
  }
  return 'completed';
}

function toLocalDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function buildLastSevenDays(sessions = [], summaryDailyCounts = null) {
  const days = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const todayKey = toLocalDateKey(today);

  for (let i = 6; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = toLocalDateKey(d);
    const utcKey = d.toISOString().slice(0, 10);
    days.push({
      key,
      utcKey,
      label: d.toLocaleDateString('en-US', { weekday: 'short' }),
      dateLabel: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }),
      isToday: key === todayKey,
      count: 0,
      minutes: 0,
    });
  }

  // Prefer server-side SQL daily aggregation when available so >100 sessions stay accurate
  if (Array.isArray(summaryDailyCounts) && summaryDailyCounts.length > 0) {
    const byUtc = new Map(days.map((d) => [d.utcKey, d]));
    const byLocal = new Map(days.map((d) => [d.key, d]));
    for (const row of summaryDailyCounts) {
      if (!row?.day) continue;
      const bucket = byLocal.get(row.day) || byUtc.get(row.day);
      if (bucket) {
        bucket.count += Number(row.count || 0);
        bucket.minutes += Number(row.minutes || 0);
      }
    }
    return days;
  }

  const byKey = new Map(days.map((d) => [d.key, d]));
  for (const s of sessions) {
    if (!s?.timestamp) continue;
    const d = new Date(s.timestamp);
    if (Number.isNaN(d.getTime())) continue;
    const bucket = byKey.get(toLocalDateKey(d));
    if (bucket) {
      bucket.count += 1;
      bucket.minutes += Math.round((s.totalDuration || 0) / 60);
    }
  }
  return days;
}

export function computeSessionMetrics(userSessions = [], summary = null) {
  let completed = 0;
  let active = 0;
  let abandoned = 0;
  let totalSeconds = 0;

  for (const s of userSessions) {
    const outcome = getSessionOutcome(s);
    if (outcome === 'active') active += 1;
    else if (outcome === 'abandoned') abandoned += 1;
    else completed += 1;
    totalSeconds += Number(s.totalDuration || 0);
  }

  const hasSummary = summary && Number(summary.totalSessions) >= userSessions.length && Number(summary.totalSessions) > 0;
  const total = hasSummary ? Number(summary.totalSessions) : userSessions.length;

  if (hasSummary) {
    completed = Number(summary.completedSessions || 0);
    active = Number(summary.activeSessions || 0);
    abandoned = Number(summary.abandonedSessions || 0);
    totalSeconds = Number(summary.totalFocusSeconds || totalSeconds);
  }

  const avgSeconds = total > 0 ? Math.round(totalSeconds / total) : 0;

  let avgFocus = '—';
  if (hasSummary && Number.isFinite(Number(summary.avgFocusRating)) && Number(summary.avgFocusRating) > 0) {
    avgFocus = Number(summary.avgFocusRating).toFixed(1);
  } else {
    const ratings = userSessions
      .map((s) => Number(s.focus))
      .filter((r) => Number.isFinite(r) && r > 0);
    if (ratings.length > 0) {
      avgFocus = (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1);
    }
  }

  const completedPct = total > 0 ? (completed / total) * 100 : 0;
  const activePct = total > 0 ? (active / total) * 100 : 0;
  const abandonedPct = total > 0 ? (abandoned / total) * 100 : 0;

  return {
    total,
    completed,
    active,
    abandoned,
    totalSeconds,
    totalHours: (totalSeconds / 3600).toFixed(1),
    avgSeconds,
    avgFocus,
    completedPct,
    activePct,
    abandonedPct,
    completionRate: total > 0 ? Math.round((completed / total) * 100) : 0,
    daily: buildLastSevenDays(userSessions, summary?.dailyCounts || null),
  };
}

export function formatRelativeTime(timestamp) {
  if (!timestamp) return 'Never';
  const date = new Date(timestamp);
  if (Number.isNaN(date.getTime())) return 'Never';
  const diffSec = Math.floor((Date.now() - date.getTime()) / 1000);
  if (diffSec < 45) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  if (diffSec < 7 * 86400) return `${Math.floor(diffSec / 86400)}d ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

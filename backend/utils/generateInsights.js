import transformSessionForDashboard from "./transformSessionForDashboard.js";
import {
  getProductDate,
  isValidTimezone,
  normalizeTimezone,
} from "./dateUtils.js";

const MONDAY_FIRST_DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const UTC_SUNDAY_FIRST_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function shiftProductDate(productDateStr, deltaDays) {
  const [y, m, d] = productDateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function getWeekdayForProductDate(productDateStr) {
  const [y, m, d] = productDateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return UTC_SUNDAY_FIRST_DAYS[dt.getUTCDay()];
}

function getSessionProductDate(session, timezone) {
  const ts = session?.startedAt || session?.createdAt;
  if (!ts) return null;
  return getProductDate(ts, timezone);
}

function isSessionCompleted(session) {
  if (!session) return false;
  if (session.completionType != null) {
    return session.completionType === "completed";
  }
  return Boolean(session.endedAt != null && session.isDone === true);
}

const calculateProductivityScore = (kpis) => {
  if (!kpis) return 0;

  const focusScore = Math.min((kpis.totalFocusTime / 3600) * 10, 40); // max 40 pts
  const sessionScore = Math.min(kpis.sessionsCompleted * 5, 30); // max 30 pts
  const moodScore = (parseFloat(kpis.avgMood) / 5) * 20; // max 20 pts
  const focusQualityScore = (parseFloat(kpis.avgFocus) / 5) * 10; // max 10 pts

  return Math.round(focusScore + sessionScore + moodScore + focusQualityScore);
};

const generateDailyComparison = (sessions, timezone, todayProductDate) => {
  const thisWeekData = {};
  const lastWeekData = {};
  MONDAY_FIRST_DAYS.forEach((day) => {
    thisWeekData[day] = 0;
    lastWeekData[day] = 0;
  });

  const thisWeekStart = shiftProductDate(todayProductDate, -6);
  const lastWeekStart = shiftProductDate(todayProductDate, -13);
  const lastWeekEnd = shiftProductDate(todayProductDate, -7);

  sessions.forEach((session) => {
    const pDate = getSessionProductDate(session, timezone);
    if (!pDate) return;
    const dayName = getWeekdayForProductDate(pDate);
    const focusMinutes = (session.actualFocusDuration || 0) / 60;

    if (pDate >= thisWeekStart && pDate <= todayProductDate) {
      thisWeekData[dayName] += focusMinutes;
    } else if (pDate >= lastWeekStart && pDate <= lastWeekEnd) {
      lastWeekData[dayName] += focusMinutes;
    }
  });

  return MONDAY_FIRST_DAYS.map((day) => ({
    day,
    thisWeek: Math.round(thisWeekData[day] || 0),
    lastWeek: Math.round(lastWeekData[day] || 0),
  }));
};

const generateMoodTrend = (sessions, timezone, todayProductDate) => {
  const moodByDay = {};
  const focusByDay = {};

  MONDAY_FIRST_DAYS.forEach((day) => {
    moodByDay[day] = [];
    focusByDay[day] = [];
  });

  const thisWeekStart = shiftProductDate(todayProductDate, -6);

  sessions.forEach((session) => {
    const pDate = getSessionProductDate(session, timezone);
    if (!pDate || pDate < thisWeekStart || pDate > todayProductDate) return;

    const dayName = getWeekdayForProductDate(pDate);

    if (session.feedbackMood != null) {
      const mood = Number(session.feedbackMood);
      if (!isNaN(mood)) moodByDay[dayName].push(mood);
    }
    if (session.feedbackFocus != null) {
      const focus = Number(session.feedbackFocus);
      if (!isNaN(focus)) focusByDay[dayName].push(focus);
    }
  });

  return MONDAY_FIRST_DAYS.map((day) => {
    const moodArr = moodByDay[day];
    const focusArr = focusByDay[day];

    const avgMood =
      moodArr.length > 0
        ? moodArr.reduce((a, b) => a + b, 0) / moodArr.length
        : null;

    const avgFocus =
      focusArr.length > 0
        ? focusArr.reduce((a, b) => a + b, 0) / focusArr.length
        : null;

    return {
      day,
      mood: avgMood !== null ? Number(avgMood.toFixed(1)) : null,
      focus: avgFocus !== null ? Number(avgFocus.toFixed(1)) : null,
    };
  });
};

const generateSessionsByDay = (sessions, timezone, todayProductDate) => {
  const sessionsByDay = {};
  MONDAY_FIRST_DAYS.forEach((day) => (sessionsByDay[day] = 0));

  const thisWeekStart = shiftProductDate(todayProductDate, -6);

  sessions.forEach((session) => {
    const pDate = getSessionProductDate(session, timezone);
    if (!pDate || pDate < thisWeekStart || pDate > todayProductDate) return;

    const dayName = getWeekdayForProductDate(pDate);
    sessionsByDay[dayName]++;
  });

  return MONDAY_FIRST_DAYS.map((day) => ({
    day,
    sessions: sessionsByDay[day] || 0,
  }));
};

const generateInsights = async (userId, sessions, options = {}) => {
  const summarizedSessions = sessions.map(transformSessionForDashboard);
  const timezone = isValidTimezone(options.timezone)
    ? normalizeTimezone(options.timezone)
    : "UTC";
  const asOfDate = options.asOfDate ? new Date(options.asOfDate) : new Date();
  const todayProductDate = getProductDate(asOfDate, timezone);

  if (summarizedSessions.length === 0) {
    return {
      kpis: {
        totalFocusTime: 0,
        sessionsStarted: 0,
        sessionsCompleted: 0,
        avgSessions: "0.0",
        avgMood: "0.0",
        avgFocus: "0.0",
        avgSessionLength: 0,
        avgTodosCompleted: "0.0",
      },
      productivityScore: 0,
      focusVsBreakData: [
        { name: "Focus", value: 0, fill: "#805AD5" },
        { name: "Break", value: 0, fill: "#4A5568" },
      ],
      focusMoodData: [
        { subject: "Focus", value: 0, fullMark: 5 },
        { subject: "Mood", value: 0, fullMark: 5 },
      ],
      topDistractions: [],
      focusTrends: MONDAY_FIRST_DAYS.map((day) => ({ day, focusTime: 0 })),
      dailyComparison: MONDAY_FIRST_DAYS.map((day) => ({
        day,
        thisWeek: 0,
        lastWeek: 0,
      })),
      moodTrend: MONDAY_FIRST_DAYS.map((day) => ({
        day,
        mood: null,
        focus: null,
      })),
      sessionsByDay: MONDAY_FIRST_DAYS.map((day) => ({ day, sessions: 0 })),
      completionRate: [
        { name: "Completed", value: 0 },
        { name: "Incomplete", value: 0 },
      ],
    };
  }

  // KPIs calculations
  const totalFocusTime = summarizedSessions.reduce(
    (acc, s) => acc + (s.actualFocusDuration || 0),
    0
  );
  const sessionsCompleted = summarizedSessions.filter(isSessionCompleted).length;
  const sessionsStarted = summarizedSessions.filter(
    (s) => s.endedAt != null || isSessionCompleted(s) || s.status === "completed"
  ).length;
  const avgSessions =
    sessionsCompleted > 0 && sessionsStarted > 0
      ? (sessionsCompleted / sessionsStarted) * 100
      : 0;

  const validMoods = summarizedSessions
    .map((s) => s.feedbackMood)
    .filter((m) => m != null);
  const validFocus = summarizedSessions
    .map((s) => s.feedbackFocus)
    .filter((f) => f != null);
  const avgMood = validMoods.length
    ? validMoods.reduce((a, b) => a + b, 0) / validMoods.length
    : 0;
  const avgFocus = validFocus.length
    ? validFocus.reduce((a, b) => a + b, 0) / validFocus.length
    : 0;
  const totalSessionDurations = summarizedSessions.reduce(
    (acc, s) =>
      acc + (s.actualFocusDuration || 0) + (s.actualBreakDuration || 0),
    0
  );
  const avgSessionLength = totalSessionDurations / summarizedSessions.length;
  const knownTodoSessions = summarizedSessions.filter(
    (s) => typeof s.todosCompleted === "number" && Number.isFinite(s.todosCompleted)
  );
  const avgTodosCompleted =
    knownTodoSessions.length > 0
      ? knownTodoSessions.reduce((acc, s) => acc + s.todosCompleted, 0) /
        knownTodoSessions.length
      : 0;

  const kpis = {
    totalFocusTime,
    sessionsStarted,
    sessionsCompleted,
    avgSessions: avgSessions.toFixed(1),
    avgMood: avgMood.toFixed(1),
    avgFocus: avgFocus.toFixed(1),
    avgSessionLength,
    avgTodosCompleted: avgTodosCompleted.toFixed(1),
  };
  // Productivity Score
  const productivityScore = calculateProductivityScore(kpis);

  // Focus vs Break pie data
  const totalBreakTime = summarizedSessions.reduce(
    (acc, s) => acc + (s.actualBreakDuration || 0),
    0
  );
  const focusVsBreakData = [
    { name: "Focus", value: totalFocusTime, fill: "#805AD5" },
    { name: "Break", value: totalBreakTime, fill: "#4A5568" },
  ];

  // Focus Mood Radar chart data
  const focusMoodData = [
    { subject: "Focus", value: parseFloat(kpis.avgFocus), fullMark: 5 },
    { subject: "Mood", value: parseFloat(kpis.avgMood), fullMark: 5 },
  ];

  // Top distractions
  const distractionCounts = {};
  summarizedSessions.forEach((s) => {
    if (s.feedbackDistractions) {
      const distraction = s.feedbackDistractions.toLowerCase().trim();
      if (distraction) {
        distractionCounts[distraction] =
          (distractionCounts[distraction] || 0) + 1;
      }
    }
  });
  const topDistractions = Object.entries(distractionCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  // Generate trends, daily comparison, sessions by day
  const dailyComparison = generateDailyComparison(summarizedSessions, timezone, todayProductDate);
  const moodTrend = generateMoodTrend(summarizedSessions, timezone, todayProductDate);
  const sessionsByDay = generateSessionsByDay(summarizedSessions, timezone, todayProductDate);

  // Completion rate
  const completedCount = sessionsCompleted;
  const incompleteCount = summarizedSessions.length - completedCount;
  const completionRate = [
    { name: "Completed", value: completedCount },
    { name: "Incomplete", value: incompleteCount },
  ];

  // Focus trends - 7-day rolling window aligned with dailyComparison.thisWeek, moodTrend, and sessionsByDay
  const thisWeekStart = shiftProductDate(todayProductDate, -6);
  const dailyTotals = {};
  MONDAY_FIRST_DAYS.forEach((day) => (dailyTotals[day] = 0));
  summarizedSessions.forEach((session) => {
    const pDate = getSessionProductDate(session, timezone);
    if (!pDate || pDate < thisWeekStart || pDate > todayProductDate) return;
    const dayName = getWeekdayForProductDate(pDate);
    dailyTotals[dayName] += (session.actualFocusDuration || 0) / 60;
  });
  const focusTrends = MONDAY_FIRST_DAYS.map((day) => ({
    day,
    focusTime: Math.round(dailyTotals[day]),
  }));

  return {
    kpis,
    productivityScore,
    focusVsBreakData,
    focusMoodData,
    topDistractions,
    focusTrends,
    dailyComparison,
    moodTrend,
    sessionsByDay,
    completionRate,
  };
};

export default generateInsights;

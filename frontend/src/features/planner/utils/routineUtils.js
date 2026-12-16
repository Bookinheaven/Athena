import {
  getTodayProductDate,
  getTomorrowProductDate,
  parseProductDate,
} from "@/utils/dateUtils.js";

export const ISO_WEEKDAYS = [
  { day: 1, short: "Mon", label: "Monday" },
  { day: 2, short: "Tue", label: "Tuesday" },
  { day: 3, short: "Wed", label: "Wednesday" },
  { day: 4, short: "Thu", label: "Thursday" },
  { day: 5, short: "Fri", label: "Friday" },
  { day: 6, short: "Sat", label: "Saturday" },
  { day: 7, short: "Sun", label: "Sunday" },
];

export function formatRecurrence(recurrenceType, recurrenceDays = []) {
  if (recurrenceType === "daily") {
    return "Every day";
  }

  const days = Array.isArray(recurrenceDays) ? [...recurrenceDays].sort((a, b) => a - b) : [];
  if (days.length === 0) return "No days selected";
  if (days.length === 7) return "Every day";

  const isWeekdays =
    days.length === 5 && days.every((d, i) => d === i + 1);
  if (isWeekdays) return "Weekdays (Mon–Fri)";

  const isWeekends =
    days.length === 2 && days[0] === 6 && days[1] === 7;
  if (isWeekends) return "Weekends (Sat–Sun)";

  const shortNames = days.map((d) => {
    const found = ISO_WEEKDAYS.find((w) => w.day === d);
    return found ? found.short : `Day ${d}`;
  });

  return shortNames.join(", ");
}

export function formatTargetTime(timeStr) {
  if (!timeStr) return null;
  const parts = String(timeStr).split(":");
  if (parts.length < 2) return timeStr;

  const hours = parseInt(parts[0], 10);
  const minutes = parts[1].padStart(2, "0");

  if (isNaN(hours)) return timeStr;

  const ampm = hours >= 12 ? "PM" : "AM";
  const displayHours = hours % 12 === 0 ? 12 : hours % 12;

  return `${displayHours}:${minutes} ${ampm}`;
}

/**
 * Computes a truthful next-scheduled label from existing routine recurrence and start date
 * fields without fabricating history or occurrence state.
 */
export function getNextScheduledLabel(
  routine,
  todayProductDate = getTodayProductDate()
) {
  if (!routine || routine.status !== "active" || !routine.recurrenceType) {
    return null;
  }

  const recType = routine.recurrenceType;
  const activeDays =
    recType === "daily"
      ? [1, 2, 3, 4, 5, 6, 7]
      : Array.isArray(routine.recurrenceDays)
      ? routine.recurrenceDays
      : [];

  if (activeDays.length === 0) return null;

  const startAnchor =
    routine.startProductDate && routine.startProductDate > todayProductDate
      ? routine.startProductDate
      : todayProductDate;
  const { year, month, day } = parseProductDate(startAnchor);
  const baseNoon = new Date(year, month - 1, day, 12, 0, 0);
  if (Number.isNaN(baseNoon.getTime())) return null;

  const tomorrowDate = getTomorrowProductDate();

  for (let offset = 0; offset < 7; offset++) {
    const candidate = new Date(baseNoon);
    candidate.setDate(baseNoon.getDate() + offset);
    const jsDay = candidate.getDay();
    const isoDay = jsDay === 0 ? 7 : jsDay;
    if (!activeDays.includes(isoDay)) continue;

    const candidateProductDate = `${candidate.getFullYear()}-${String(
      candidate.getMonth() + 1
    ).padStart(2, "0")}-${String(candidate.getDate()).padStart(2, "0")}`;

    if (candidateProductDate === todayProductDate) {
      return "Next: Today";
    }
    if (candidateProductDate === tomorrowDate) {
      return "Next: Tomorrow";
    }
    const dayEntry = ISO_WEEKDAYS.find((w) => w.day === isoDay);
    return dayEntry ? `Next: ${dayEntry.short}` : null;
  }

  return null;
}

/**
 * Computes the total estimated minutes summed across checklist steps that specify
 * a positive integer duration.
 */
export function computeStepsTotalMinutes(steps = []) {
  if (!Array.isArray(steps)) return 0;
  let total = 0;
  for (const step of steps) {
    if (!step) continue;
    const raw = step.estimatedMinutes;
    if (raw === "" || raw === null || raw === undefined) continue;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      total += Math.round(parsed);
    }
  }
  return total;
}

export function validateRoutinePayload(formData) {
  const errors = {};

  if (!formData.title || !formData.title.trim()) {
    errors.title = "Routine title is required";
  } else if (formData.title.trim().length > 150) {
    errors.title = "Routine title must be 150 characters or less";
  }

  if (formData.recurrenceType === "selected_days") {
    if (!Array.isArray(formData.recurrenceDays) || formData.recurrenceDays.length === 0) {
      errors.recurrenceDays = "Select at least one weekday";
    }
  }

  const rawEst = formData.estimatedMinutes;
  const est = Number(rawEst);
  if (
    rawEst === "" ||
    rawEst === null ||
    rawEst === undefined ||
    !Number.isInteger(est) ||
    est < 1 ||
    est > 480
  ) {
    errors.estimatedMinutes = "Estimated duration must be between 1 and 480 minutes";
  }

  if (!Array.isArray(formData.steps) || formData.steps.length === 0) {
    errors.steps = "At least one step is required";
  } else {
    const emptyStepIndex = formData.steps.findIndex(
      (s) => !s || typeof s.title !== "string" || !s.title.trim()
    );
    if (emptyStepIndex !== -1) {
      errors.stepTitles = `Step #${emptyStepIndex + 1} requires a title`;
    } else {
      const invalidStepEstIdx = formData.steps.findIndex((s) => {
        if (s.estimatedMinutes === null || s.estimatedMinutes === undefined || s.estimatedMinutes === "") {
          return false;
        }
        const n = Number(s.estimatedMinutes);
        return !Number.isInteger(n) || n < 1 || n > 180;
      });
      if (invalidStepEstIdx !== -1) {
        errors.stepTitles = `Step #${invalidStepEstIdx + 1} duration must be between 1 and 180 minutes`;
      }
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

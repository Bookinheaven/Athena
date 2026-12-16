import { toStartOfDayUTC } from "./dateUtils.js";

export function getStartOfDay(date = new Date()) {
  return toStartOfDayUTC(date);
}

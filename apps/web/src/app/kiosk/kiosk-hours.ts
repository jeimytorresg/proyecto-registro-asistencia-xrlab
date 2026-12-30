import { GRID_END_HOUR, GRID_START_HOUR } from '../shared/schedule/schedule-grid';

export const OPEN_MARGIN_MINUTES = 30;
export const AFTER_HOURS_SHOW_MS = 15 * 60_000;
const MINUTES_PER_HOUR = 60;

export function isLabOpen(atMs: number): boolean {
  const date = new Date(atMs);
  const minuteOfDay = date.getHours() * MINUTES_PER_HOUR + date.getMinutes();

  return (
    minuteOfDay >= GRID_START_HOUR * MINUTES_PER_HOUR - OPEN_MARGIN_MINUTES &&
    minuteOfDay < GRID_END_HOUR * MINUTES_PER_HOUR + OPEN_MARGIN_MINUTES
  );
}

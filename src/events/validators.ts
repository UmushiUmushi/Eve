import { computeEventWindow } from './timing.js';

/** Validate the `YYYY-MM-DD` field from the edit modal. Returns an error message, or null. */
export function validateDate(date: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return 'Invalid date format — use YYYY-MM-DD (e.g. 2026-03-25).';
  }
  const [year, month, day] = date.split('-').map(Number);
  // Construct a Date and verify the components match (catches overflow like month 13, day 32)
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return `Invalid date — ${date} is not a real calendar date.`;
  }
  return null;
}

/** Validate the `HH:mm` or `HH:mm-HH:mm` field from the edit modal. */
export function validateTime(time: string): string | null {
  const parts = time.includes('-') ? time.split('-').map((t) => t.trim()) : [time.trim()];

  if (parts.length > 2) {
    return 'Invalid time format — use HH:mm (e.g. 19:00) or HH:mm-HH:mm (e.g. 19:00-22:00).';
  }

  for (const part of parts) {
    if (!/^\d{2}:\d{2}$/.test(part)) {
      return 'Invalid time format — use HH:mm (e.g. 19:00) or HH:mm-HH:mm (e.g. 19:00-22:00).';
    }
    const [h, m] = part.split(':').map(Number);
    if (h > 23 || m > 59) {
      return `Invalid time — ${part} is not a valid time.`;
    }
  }
  return null;
}

/**
 * Check that the event actually lands in the future.
 *
 * Discord rejects a scheduled event whose start time has already passed, and
 * that rejection previously surfaced to the user as a raw API error. Checked
 * at confirm rather than in the modal because it depends on the timezone,
 * which is chosen outside the modal.
 */
export function validateEventTiming(
  date: string,
  time: string,
  timezone: string,
  now: Date = new Date(),
): string | null {
  const { startTime } = computeEventWindow(date, time, timezone);
  if (startTime.getTime() <= now.getTime()) {
    return `That start time has already passed (${date} ${time}). Edit the details to a future date or time.`;
  }
  return null;
}

/** Render "19:00-22:00" as "19:00 - 22:00" for the preview. */
export function formatTimeDisplay(time: string): string {
  if (time.includes('-')) {
    const [start, end] = time.split('-').map((t) => t.trim());
    return `${start} - ${end}`;
  }
  return time;
}

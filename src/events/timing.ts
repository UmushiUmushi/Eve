/**
 * Event time arithmetic.
 *
 * Pure functions, deliberately free of Discord types, so the timezone maths
 * that used to be buried in create.ts can be tested directly.
 */

const DEFAULT_DURATION_MS = 2 * 60 * 60 * 1000;

export interface TimeRange {
  startTimeStr: string;
  endTimeStr: string | null;
}

/** Split "19:00" or "19:00-22:00" into its parts. */
export function parseTimeRange(time: string): TimeRange {
  const parts = time.split('-').map((t) => t.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return { startTimeStr: parts[0], endTimeStr: parts[parts.length - 1] };
  }
  return { startTimeStr: parts[0] ?? time.trim(), endTimeStr: null };
}

/**
 * Interpret `YYYY-MM-DD` + `HH:mm` as a wall-clock time in `timezone` and
 * return the corresponding UTC instant.
 *
 * Works by guessing that the desired local time is UTC, asking what local time
 * that instant actually maps to in the target zone, and correcting by the
 * difference. Two passes, because the offset itself can change across the
 * boundary being measured (DST transitions).
 */
export function toUTC(dateStr: string, timeStr: string, timezone: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number);
  const [hour, minute] = timeStr.split(':').map(Number);

  const target = Date.UTC(year, month - 1, day, hour, minute);

  let guess = target;
  for (let i = 0; i < 2; i++) {
    const offset = timezoneOffsetAt(guess, timezone);
    const corrected = target - offset;
    if (corrected === guess) break;
    guess = corrected;
  }

  return new Date(guess);
}

/** How far ahead of UTC `timezone` is at the given instant, in milliseconds. */
function timezoneOffsetAt(instant: number, timezone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(new Date(instant));

  const get = (type: string): number => Number(parts.find((p) => p.type === type)?.value ?? '0');

  // Intl renders midnight as hour 24 in some locales/engines.
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  );

  return asUtc - instant;
}

export interface EventWindow {
  startTime: Date;
  endTime: Date;
}

/**
 * Resolve the parsed date/time into a concrete start and end instant.
 *
 * An end that is not after the start is read as an overnight event and rolled
 * to the following day — "22:00-02:00" means finishing at 2am tomorrow, not a
 * negative-length event, which Discord rejects outright.
 */
export function computeEventWindow(date: string, time: string, timezone: string): EventWindow {
  const { startTimeStr, endTimeStr } = parseTimeRange(time);
  const startTime = toUTC(date, startTimeStr, timezone);

  if (!endTimeStr) {
    return { startTime, endTime: new Date(startTime.getTime() + DEFAULT_DURATION_MS) };
  }

  let endTime = toUTC(date, endTimeStr, timezone);
  if (endTime.getTime() <= startTime.getTime()) {
    endTime = toUTC(nextDay(date), endTimeStr, timezone);
  }

  return { startTime, endTime };
}

/** Advance a YYYY-MM-DD string by one calendar day. */
export function nextDay(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day));
  d.setUTCDate(d.getUTCDate() + 1);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

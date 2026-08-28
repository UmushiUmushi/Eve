import { describe, it, expect } from 'vitest';
import { parseTimeRange, toUTC, computeEventWindow, nextDay } from '../timing.js';

describe('parseTimeRange', () => {
  it('parses a single time', () => {
    expect(parseTimeRange('19:00')).toEqual({ startTimeStr: '19:00', endTimeStr: null });
  });

  it('parses a range', () => {
    expect(parseTimeRange('19:00-22:00')).toEqual({ startTimeStr: '19:00', endTimeStr: '22:00' });
  });

  it('tolerates whitespace around the separator', () => {
    expect(parseTimeRange('19:00 - 22:00')).toEqual({ startTimeStr: '19:00', endTimeStr: '22:00' });
  });

  it('takes first and last when extra separators appear', () => {
    expect(parseTimeRange('19:00-20:00-22:00')).toEqual({ startTimeStr: '19:00', endTimeStr: '22:00' });
  });
});

describe('toUTC', () => {
  it('treats UTC as a no-op', () => {
    expect(toUTC('2026-06-15', '12:00', 'UTC').toISOString()).toBe('2026-06-15T12:00:00.000Z');
  });

  it('converts a fixed-offset zone', () => {
    // Tokyo is UTC+9 year-round.
    expect(toUTC('2026-06-15', '12:00', 'Asia/Tokyo').toISOString()).toBe('2026-06-15T03:00:00.000Z');
  });

  it('applies standard time in winter', () => {
    // Vancouver in January is PST (UTC-8).
    expect(toUTC('2026-01-15', '19:00', 'America/Vancouver').toISOString()).toBe('2026-01-16T03:00:00.000Z');
  });

  it('applies daylight time in summer', () => {
    // Same wall-clock time in July is PDT (UTC-7) — one hour less offset.
    expect(toUTC('2026-07-15', '19:00', 'America/Vancouver').toISOString()).toBe('2026-07-16T02:00:00.000Z');
  });

  it('handles a southern-hemisphere zone where the seasons invert', () => {
    // Sydney is UTC+10 in July (standard) and UTC+11 in January (daylight).
    expect(toUTC('2026-07-15', '12:00', 'Australia/Sydney').toISOString()).toBe('2026-07-15T02:00:00.000Z');
    expect(toUTC('2026-01-15', '12:00', 'Australia/Sydney').toISOString()).toBe('2026-01-15T01:00:00.000Z');
  });

  it('handles times either side of a spring-forward boundary', () => {
    // US DST begins 2026-03-08 at 02:00 local.
    expect(toUTC('2026-03-07', '12:00', 'America/New_York').toISOString()).toBe('2026-03-07T17:00:00.000Z');
    expect(toUTC('2026-03-09', '12:00', 'America/New_York').toISOString()).toBe('2026-03-09T16:00:00.000Z');
  });

  it('handles times either side of a fall-back boundary', () => {
    // US DST ends 2026-11-01 at 02:00 local.
    expect(toUTC('2026-10-31', '12:00', 'America/New_York').toISOString()).toBe('2026-10-31T16:00:00.000Z');
    expect(toUTC('2026-11-02', '12:00', 'America/New_York').toISOString()).toBe('2026-11-02T17:00:00.000Z');
  });

  it('resolves midnight without rolling to the wrong day', () => {
    expect(toUTC('2026-06-15', '00:00', 'UTC').toISOString()).toBe('2026-06-15T00:00:00.000Z');
    expect(toUTC('2026-06-15', '00:00', 'Asia/Tokyo').toISOString()).toBe('2026-06-14T15:00:00.000Z');
  });

  it('produces a valid instant for a local time that does not exist', () => {
    // 02:30 on a spring-forward morning is skipped by the clock.
    const d = toUTC('2026-03-08', '02:30', 'America/New_York');
    expect(Number.isNaN(d.getTime())).toBe(false);
  });
});

describe('nextDay', () => {
  it('advances within a month', () => {
    expect(nextDay('2026-06-15')).toBe('2026-06-16');
  });

  it('rolls over a month boundary', () => {
    expect(nextDay('2026-06-30')).toBe('2026-07-01');
  });

  it('rolls over a year boundary', () => {
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
  });

  it('handles a leap day', () => {
    expect(nextDay('2028-02-28')).toBe('2028-02-29');
    expect(nextDay('2028-02-29')).toBe('2028-03-01');
  });
});

describe('computeEventWindow', () => {
  it('defaults to a two-hour event when no end time is given', () => {
    const { startTime, endTime } = computeEventWindow('2026-06-15', '19:00', 'UTC');
    expect(startTime.toISOString()).toBe('2026-06-15T19:00:00.000Z');
    expect(endTime.toISOString()).toBe('2026-06-15T21:00:00.000Z');
  });

  it('honours an explicit end time', () => {
    const { startTime, endTime } = computeEventWindow('2026-06-15', '19:00-23:00', 'UTC');
    expect(startTime.toISOString()).toBe('2026-06-15T19:00:00.000Z');
    expect(endTime.toISOString()).toBe('2026-06-15T23:00:00.000Z');
  });

  it('rolls an overnight range onto the following day', () => {
    // Previously produced an end before the start, which Discord rejects.
    const { startTime, endTime } = computeEventWindow('2026-06-15', '22:00-02:00', 'UTC');
    expect(startTime.toISOString()).toBe('2026-06-15T22:00:00.000Z');
    expect(endTime.toISOString()).toBe('2026-06-16T02:00:00.000Z');
    expect(endTime.getTime()).toBeGreaterThan(startTime.getTime());
  });

  it('rolls forward when start and end are identical', () => {
    const { startTime, endTime } = computeEventWindow('2026-06-15', '19:00-19:00', 'UTC');
    expect(endTime.getTime()).toBeGreaterThan(startTime.getTime());
  });

  it('always produces an end strictly after the start', () => {
    for (const time of ['19:00', '19:00-22:00', '22:00-02:00', '00:00-00:00', '23:59-00:01']) {
      const { startTime, endTime } = computeEventWindow('2026-06-15', time, 'America/Vancouver');
      expect(endTime.getTime()).toBeGreaterThan(startTime.getTime());
    }
  });
});

import { describe, it, expect } from 'vitest';
import { validateDate, validateTime, validateEventTiming, formatTimeDisplay } from '../validators.js';

describe('validateDate', () => {
  it('accepts a well-formed date', () => {
    expect(validateDate('2026-03-25')).toBeNull();
  });

  it('accepts a leap day in a leap year', () => {
    expect(validateDate('2028-02-29')).toBeNull();
  });

  it('rejects the wrong format', () => {
    expect(validateDate('25/03/2026')).toMatch(/format/);
    expect(validateDate('2026-3-5')).toMatch(/format/);
    expect(validateDate('')).toMatch(/format/);
  });

  it('rejects an impossible month or day', () => {
    expect(validateDate('2026-13-01')).toMatch(/not a real calendar date/);
    expect(validateDate('2026-01-32')).toMatch(/not a real calendar date/);
  });

  it('rejects a leap day in a non-leap year', () => {
    expect(validateDate('2026-02-29')).toMatch(/not a real calendar date/);
  });
});

describe('validateTime', () => {
  it('accepts a single time', () => {
    expect(validateTime('19:00')).toBeNull();
    expect(validateTime('00:00')).toBeNull();
    expect(validateTime('23:59')).toBeNull();
  });

  it('accepts a range', () => {
    expect(validateTime('19:00-22:00')).toBeNull();
  });

  it('rejects the wrong format', () => {
    expect(validateTime('7pm')).toMatch(/format/);
    expect(validateTime('9:00')).toMatch(/format/);
    expect(validateTime('')).toMatch(/format/);
  });

  it('rejects out-of-range values', () => {
    expect(validateTime('24:00')).toMatch(/not a valid time/);
    expect(validateTime('19:60')).toMatch(/not a valid time/);
  });

  it('rejects more than two parts', () => {
    expect(validateTime('19:00-20:00-21:00')).toMatch(/format/);
  });
});

describe('validateEventTiming', () => {
  const now = new Date('2026-06-15T12:00:00.000Z');

  it('accepts a future event', () => {
    expect(validateEventTiming('2026-06-15', '19:00', 'UTC', now)).toBeNull();
  });

  it('rejects an event earlier the same day', () => {
    expect(validateEventTiming('2026-06-15', '09:00', 'UTC', now)).toMatch(/already passed/);
  });

  it('rejects an event on a past date', () => {
    expect(validateEventTiming('2026-06-01', '19:00', 'UTC', now)).toMatch(/already passed/);
  });

  it('judges against the selected timezone, not the server clock', () => {
    // 06:00 in Tokyo on the 16th is 21:00 UTC on the 15th — still ahead of `now`.
    expect(validateEventTiming('2026-06-16', '06:00', 'Asia/Tokyo', now)).toBeNull();
    // 20:00 in Tokyo on the 15th is 11:00 UTC — an hour before `now`.
    expect(validateEventTiming('2026-06-15', '20:00', 'Asia/Tokyo', now)).toMatch(/already passed/);
  });

  it('uses the start of a range, not the end', () => {
    expect(validateEventTiming('2026-06-15', '09:00-23:00', 'UTC', now)).toMatch(/already passed/);
  });
});

describe('formatTimeDisplay', () => {
  it('passes a single time through', () => {
    expect(formatTimeDisplay('19:00')).toBe('19:00');
  });

  it('spaces out a range', () => {
    expect(formatTimeDisplay('19:00-22:00')).toBe('19:00 - 22:00');
  });
});

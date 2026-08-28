import { describe, it, expect } from 'vitest';
import { TIMEZONES, getTimezoneLabel, DEFAULT_TIMEZONE } from '../timezones.js';
import { migrations } from '../../database/migrations/index.js';

describe('TIMEZONES', () => {
  it('every value is an IANA zone the runtime accepts', () => {
    // A typo here would break event creation for that zone only, and not until
    // someone selected it.
    for (const tz of TIMEZONES) {
      expect(() => new Intl.DateTimeFormat('en-US', { timeZone: tz.value }).format(new Date()))
        .not.toThrow();
    }
  });

  it('has no duplicate values', () => {
    const values = TIMEZONES.map((t) => t.value);
    expect(new Set(values).size).toBe(values.length);
  });

  it('has no duplicate labels', () => {
    const labels = TIMEZONES.map((t) => t.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('fits inside a Discord select menu', () => {
    expect(TIMEZONES.length).toBeLessThanOrEqual(25);
  });

  it('keeps labels within Discord\'s 100-character option limit', () => {
    for (const tz of TIMEZONES) {
      expect(tz.label.length).toBeLessThanOrEqual(100);
    }
  });
});

describe('the default timezone', () => {
  it('is one of the selectable options', () => {
    // Otherwise a fresh guild shows a raw IANA string in /eve status and the
    // timezone select menu opens with nothing pre-selected.
    expect(TIMEZONES.map((t) => t.value)).toContain(DEFAULT_TIMEZONE);
  });

  it('matches the schema default', () => {
    expect(migrations[0].up).toContain(`DEFAULT '${DEFAULT_TIMEZONE}'`);
  });
});

describe('getTimezoneLabel', () => {
  it('returns the friendly label for a known zone', () => {
    expect(getTimezoneLabel(DEFAULT_TIMEZONE)).toContain('Pacific');
  });

  it('falls back to the raw identifier for an unknown zone', () => {
    expect(getTimezoneLabel('Mars/Olympus_Mons')).toBe('Mars/Olympus_Mons');
  });
});

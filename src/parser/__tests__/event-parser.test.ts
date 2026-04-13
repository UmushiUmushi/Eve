import { describe, it, expect, beforeEach, vi } from 'vitest';
import { parseEventMessage } from '../event-parser.js';

// Fix "today" for deterministic tests
const FIXED_NOW = new Date('2026-04-09T12:00:00');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(FIXED_NOW);
});

describe('parseEventMessage', () => {
  describe('title parsing', () => {
    it('extracts the first line as title', () => {
      const result = parseEventMessage('Game Night\nBring snacks!', 'America/Vancouver');
      expect(result.title).toBe('Game Night');
      expect(result.confidence.title).toBe(true);
    });

    it('strips mentions from the title', () => {
      const result = parseEventMessage('<@&123456> Movie Night\nDetails below', 'America/Vancouver');
      expect(result.title).toBe('Movie Night');
      expect(result.confidence.title).toBe(true);
    });

    it('defaults to "Event" when title is empty after stripping', () => {
      const result = parseEventMessage('<@&123456>', 'America/Vancouver');
      expect(result.title).toBe('Event');
      expect(result.confidence.title).toBe(false);
    });

    it('truncates titles longer than 100 characters', () => {
      const longTitle = 'A'.repeat(150);
      const result = parseEventMessage(longTitle, 'America/Vancouver');
      expect(result.title.length).toBe(100);
    });
  });

  describe('date parsing', () => {
    it('parses "today"', () => {
      const result = parseEventMessage('Event today', 'America/Vancouver');
      expect(result.date).toBe('2026-04-09');
      expect(result.confidence.date).toBe(true);
    });

    it('parses "tomorrow"', () => {
      const result = parseEventMessage('Event tomorrow', 'America/Vancouver');
      expect(result.date).toBe('2026-04-10');
      expect(result.confidence.date).toBe(true);
    });

    it('parses named date "March 25"', () => {
      const result = parseEventMessage('Party on March 25', 'America/Vancouver');
      // March 25 2026 already passed (we're in April), so next year
      expect(result.date).toBe('2027-03-25');
      expect(result.confidence.date).toBe(true);
    });

    it('parses named date "May 15th"', () => {
      const result = parseEventMessage('Concert May 15th', 'America/Vancouver');
      expect(result.date).toBe('2026-05-15');
      expect(result.confidence.date).toBe(true);
    });

    it('parses named date with year "Dec 25, 2026"', () => {
      const result = parseEventMessage('Holiday party Dec 25, 2026', 'America/Vancouver');
      expect(result.date).toBe('2026-12-25');
      expect(result.confidence.date).toBe(true);
    });

    it('parses day name "this friday"', () => {
      // April 9, 2026 is a Thursday. "this friday" = April 10.
      const result = parseEventMessage('Hangout this friday', 'America/Vancouver');
      expect(result.date).toBe('2026-04-10');
      expect(result.confidence.date).toBe(true);
    });

    it('parses day name "next saturday"', () => {
      // April 9 is Thursday. Next Saturday (skip upcoming one) = April 18
      const result = parseEventMessage('BBQ next saturday', 'America/Vancouver');
      expect(result.date).toBe('2026-04-18');
      expect(result.confidence.date).toBe(true);
    });

    it('parses numeric date MM/DD', () => {
      const result = parseEventMessage('Meet up 5/20', 'America/Vancouver');
      expect(result.date).toBe('2026-05-20');
      expect(result.confidence.date).toBe(true);
    });

    it('parses numeric date MM/DD/YYYY', () => {
      const result = parseEventMessage('Event on 12/25/2026', 'America/Vancouver');
      expect(result.date).toBe('2026-12-25');
      expect(result.confidence.date).toBe(true);
    });

    it('defaults to tomorrow when no date found', () => {
      const result = parseEventMessage('Casual hangout', 'America/Vancouver');
      expect(result.date).toBe('2026-04-10');
      expect(result.confidence.date).toBe(false);
    });
  });

  describe('time parsing', () => {
    it('parses "7pm"', () => {
      const result = parseEventMessage('Event at 7pm', 'America/Vancouver');
      expect(result.time).toBe('19:00');
      expect(result.confidence.time).toBe(true);
    });

    it('parses "7:30 PM"', () => {
      const result = parseEventMessage('Starts 7:30 PM', 'America/Vancouver');
      expect(result.time).toBe('19:30');
      expect(result.confidence.time).toBe(true);
    });

    it('parses "19:00"', () => {
      const result = parseEventMessage('Event at 19:00', 'America/Vancouver');
      expect(result.time).toBe('19:00');
      expect(result.confidence.time).toBe(true);
    });

    it('parses "noon"', () => {
      const result = parseEventMessage('Lunch event at noon', 'America/Vancouver');
      expect(result.time).toBe('12:00');
      expect(result.confidence.time).toBe(true);
    });

    it('parses "midnight"', () => {
      const result = parseEventMessage('Late night at midnight', 'America/Vancouver');
      expect(result.time).toBe('00:00');
      expect(result.confidence.time).toBe(true);
    });

    it('parses 12am correctly', () => {
      const result = parseEventMessage('Event at 12am', 'America/Vancouver');
      expect(result.time).toBe('00:00');
      expect(result.confidence.time).toBe(true);
    });

    it('parses 12pm correctly', () => {
      const result = parseEventMessage('Event at 12pm', 'America/Vancouver');
      expect(result.time).toBe('12:00');
      expect(result.confidence.time).toBe(true);
    });

    it('defaults to 18:00 when no time found', () => {
      const result = parseEventMessage('Party sometime', 'America/Vancouver');
      expect(result.time).toBe('18:00');
      expect(result.confidence.time).toBe(false);
    });

    it('parses 24h time range "10:00-22:00"', () => {
      const result = parseEventMessage('Event 10:00-22:00', 'America/Vancouver');
      expect(result.time).toBe('10:00-22:00');
      expect(result.confidence.time).toBe(true);
    });

    it('parses 24h time range with spaces "10:00 - 22:00"', () => {
      const result = parseEventMessage('Event 10:00 - 22:00', 'America/Vancouver');
      expect(result.time).toBe('10:00-22:00');
      expect(result.confidence.time).toBe(true);
    });

    it('parses 12h time range "7pm-10pm"', () => {
      const result = parseEventMessage('Event 7pm-10pm', 'America/Vancouver');
      expect(result.time).toBe('19:00-22:00');
      expect(result.confidence.time).toBe(true);
    });

    it('parses 12h time range with minutes "7:30pm - 10:30pm"', () => {
      const result = parseEventMessage('Event 7:30pm - 10:30pm', 'America/Vancouver');
      expect(result.time).toBe('19:30-22:30');
      expect(result.confidence.time).toBe(true);
    });
  });

  describe('location parsing', () => {
    it('parses "location: ..."', () => {
      const result = parseEventMessage('Party\nlocation: 123 Main St', 'America/Vancouver');
      expect(result.location).toBe('123 Main St');
      expect(result.confidence.location).toBe(true);
    });

    it('parses "where: ..."', () => {
      const result = parseEventMessage('Event\nwhere: The Park', 'America/Vancouver');
      expect(result.location).toBe('The Park');
      expect(result.confidence.location).toBe(true);
    });

    it('parses "at <Place>" (capitalized, not time)', () => {
      const result = parseEventMessage('Meeting at Central Park tomorrow', 'America/Vancouver');
      expect(result.location).toBe('Central Park');
      expect(result.confidence.location).toBe(true);
    });

    it('does NOT confuse "at 7pm" as a location', () => {
      const result = parseEventMessage('Dinner at 7pm', 'America/Vancouver');
      expect(result.location).toBe('');
      expect(result.confidence.location).toBe(false);
    });

    it('defaults to empty when no location found', () => {
      const result = parseEventMessage('Casual hangout tomorrow', 'America/Vancouver');
      expect(result.location).toBe('');
      expect(result.confidence.location).toBe(false);
    });
  });

  describe('description', () => {
    it('returns the full original content as description', () => {
      const content = 'Game Night\nBring snacks and drinks!';
      const result = parseEventMessage(content, 'America/Vancouver');
      expect(result.description).toBe(content);
    });
  });
});

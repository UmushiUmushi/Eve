import { describe, it, expect } from 'vitest';
import { formatCreateResult, buildEventDescription } from '../create.js';
import { formatDeleteResult } from '../delete.js';

const THREAD = 'https://discord.com/channels/1/2';

describe('formatCreateResult', () => {
  it('links to the thread on a clean run', () => {
    const out = formatCreateResult(THREAD, []);
    expect(out).toContain('Event created');
    expect(out).toContain(THREAD);
    expect(out).not.toContain('warning');
  });

  it('lists warnings and still links to the thread', () => {
    const out = formatCreateResult(THREAD, ['⚠️ Failed to add RSVP reaction — Missing Permissions']);
    expect(out).toContain('with warnings');
    expect(out).toContain('Missing Permissions');
    expect(out).toContain(THREAD);
  });

  it('lists every warning on its own line', () => {
    const out = formatCreateResult(THREAD, ['first', 'second', 'third']);
    for (const w of ['first', 'second', 'third']) {
      expect(out).toContain(`-# • ${w}`);
    }
  });

  it('uses Discord subtext formatting throughout', () => {
    for (const line of formatCreateResult(THREAD, ['a']).split('\n')) {
      expect(line.startsWith('-# ')).toBe(true);
    }
  });
});

describe('formatDeleteResult', () => {
  it('renders each result as a bullet', () => {
    const out = formatDeleteResult(['Scheduled event deleted', 'Thread kept', 'Tracking removed']);
    expect(out).toContain('-# • Scheduled event deleted');
    expect(out).toContain('-# • Thread kept');
    expect(out).toContain('-# • Tracking removed');
  });

  it('handles an empty result list without crashing', () => {
    expect(() => formatDeleteResult([])).not.toThrow();
  });
});

describe('buildEventDescription', () => {
  const START = 1_781_000_000;

  it('strips the trigger role from the description shown on the event', () => {
    const out = buildEventDescription("<@&123> Who's up for boardgame night?", START);
    expect(out).not.toContain('<@&123>');
    expect(out).toContain("Who's up for boardgame night?");
  });

  it('appends a relative timestamp', () => {
    expect(buildEventDescription('Game night', START)).toContain(`<t:${START}:R>`);
  });

  it('adds the thread link only once the thread exists', () => {
    expect(buildEventDescription('Game night', START)).not.toContain('Go to Thread');
    expect(buildEventDescription('Game night', START, 'https://discord.com/channels/1/2'))
      .toContain('[Go to Thread](https://discord.com/channels/1/2)');
  });

  it('separates the body from the timestamp with a blank line', () => {
    expect(buildEventDescription('Game night', START)).toBe(`Game night\n\n<t:${START}:R>`);
  });

  it('omits the leading blank lines when the message was only a mention', () => {
    expect(buildEventDescription('<@&123>', START)).toBe(`<t:${START}:R>`);
  });

  it('truncates the body to 800 characters', () => {
    const out = buildEventDescription('x'.repeat(1000), START);
    expect(out.split('\n')[0]).toHaveLength(800);
  });

  it('strips before truncating, so the budget is spent on content', () => {
    const mentions = '<@&111111111111111111> '.repeat(20); // ~460 chars of markup
    const body = 'y'.repeat(800);
    expect(buildEventDescription(mentions + body, START).split('\n')[0]).toHaveLength(800);
  });
});

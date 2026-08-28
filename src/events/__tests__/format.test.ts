import { describe, it, expect } from 'vitest';
import { formatCreateResult } from '../create.js';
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

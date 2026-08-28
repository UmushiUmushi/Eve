import { describe, it, expect, beforeEach, afterAll } from 'vitest';

// Point the connection at an in-memory database before anything imports it.
// resetDatabase() between tests drops the handle, and a fresh ':memory:'
// connection starts empty, so every test gets a clean, migrated schema.
process.env.EVE_DB_PATH = ':memory:';

const { resetDatabase, closeDatabase, getDatabase } = await import('../connection.js');
const q = await import('../queries.js');
const { DEFAULT_TIMEZONE } = await import('../../util/timezones.js');

beforeEach(() => {
  resetDatabase();
  getDatabase();
});

afterAll(() => closeDatabase());

describe('guild config', () => {
  it('creates a row with defaults on first read', () => {
    const config = q.getGuildConfig('g1');
    expect(config.guild_id).toBe('g1');
    expect(config.default_emoji).toBe('🎟️');
    expect(config.timezone).toBe(DEFAULT_TIMEZONE);
  });

  it('returns the same row on subsequent reads', () => {
    q.getGuildConfig('g1');
    q.setGuildEmoji('g1', '🎉');
    expect(q.getGuildConfig('g1').default_emoji).toBe('🎉');
  });

  it('sets emoji and timezone for a guild that has no row yet', () => {
    q.setGuildTimezone('g2', 'Europe/Berlin');
    expect(q.getGuildConfig('g2').timezone).toBe('Europe/Berlin');
  });

  it('keeps guilds independent', () => {
    q.setGuildEmoji('g1', '🎉');
    expect(q.getGuildConfig('g2').default_emoji).toBe('🎟️');
  });
});

describe('watched channels', () => {
  it('adds, lists and removes', () => {
    q.addWatchedChannel('g1', 'c1');
    q.addWatchedChannel('g1', 'c2');
    expect(q.getWatchedChannels('g1').sort()).toEqual(['c1', 'c2']);
    expect(q.isWatchedChannel('g1', 'c1')).toBe(true);
    expect(q.removeWatchedChannel('g1', 'c1')).toBe(true);
    expect(q.isWatchedChannel('g1', 'c1')).toBe(false);
  });

  it('is idempotent on add', () => {
    q.addWatchedChannel('g1', 'c1');
    q.addWatchedChannel('g1', 'c1');
    expect(q.getWatchedChannels('g1')).toEqual(['c1']);
  });

  it('reports false when removing something not watched', () => {
    expect(q.removeWatchedChannel('g1', 'nope')).toBe(false);
  });

  it('scopes channels to their guild', () => {
    q.addWatchedChannel('g1', 'c1');
    expect(q.isWatchedChannel('g2', 'c1')).toBe(false);
    expect(q.getWatchedChannels('g2')).toEqual([]);
  });
});

describe('trigger roles', () => {
  it('returns null when unset', () => {
    expect(q.getTriggerRole('g1')).toBeNull();
  });

  it('stores one role per guild, replacing any previous', () => {
    q.setTriggerRole('g1', 'r1');
    q.setTriggerRole('g1', 'r2');
    expect(q.getTriggerRole('g1')).toBe('r2');
  });
});

describe('tracked events', () => {
  function add(overrides: Partial<Record<string, string | null>> = {}) {
    return q.addTrackedEvent(
      (overrides.guildId as string) ?? 'g1',
      (overrides.channelId as string) ?? 'c1',
      (overrides.messageId as string) ?? 'm1',
      (overrides.threadId as string) ?? 't1',
      overrides.scheduledEventId !== undefined ? overrides.scheduledEventId : 'se1',
      '🎟️',
      'u1',
      (overrides.eventEnd as string) ?? '2026-06-15T21:00:00.000Z',
    );
  }

  it('round-trips by message id', () => {
    add();
    const row = q.getTrackedEventByMessage('m1');
    expect(row).toMatchObject({
      guild_id: 'g1', channel_id: 'c1', message_id: 'm1',
      thread_id: 't1', scheduled_event_id: 'se1', created_by: 'u1',
    });
  });

  it('looks up by thread and scheduled event', () => {
    add();
    expect(q.getTrackedEventByThread('t1')?.message_id).toBe('m1');
    expect(q.getTrackedEventByScheduledEvent('se1')?.message_id).toBe('m1');
  });

  it('returns undefined for unknown ids', () => {
    expect(q.getTrackedEventByMessage('nope')).toBeUndefined();
    expect(q.getTrackedEventByThread('nope')).toBeUndefined();
    expect(q.getTrackedEventByScheduledEvent('nope')).toBeUndefined();
  });

  it('refuses a second event for the same message', () => {
    add();
    expect(() => add()).toThrow(/UNIQUE/);
  });

  it('clears the scheduled event id without removing the row', () => {
    add();
    q.clearScheduledEventId('m1');
    const row = q.getTrackedEventByMessage('m1');
    expect(row?.scheduled_event_id).toBeNull();
    expect(row?.thread_id).toBe('t1');
  });

  it('removes and reports whether anything was removed', () => {
    add();
    expect(q.removeTrackedEvent('m1')).toBe(true);
    expect(q.removeTrackedEvent('m1')).toBe(false);
    expect(q.getTrackedEventByMessage('m1')).toBeUndefined();
  });

  it('accepts a null scheduled event id', () => {
    add({ scheduledEventId: null });
    expect(q.getTrackedEventByMessage('m1')?.scheduled_event_id).toBeNull();
  });
});

describe('expired tracked events', () => {
  function addEnding(messageId: string, eventEnd: string | null) {
    q.addTrackedEvent('g1', 'c1', messageId, `t-${messageId}`, null, '🎟️', 'u1', eventEnd);
  }

  it('selects only events past the threshold', () => {
    const longAgo = new Date(Date.now() - 30 * 24 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    const recent = new Date(Date.now() - 1 * 24 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    addEnding('old', longAgo);
    addEnding('new', recent);

    const expired = q.getExpiredTrackedEvents(7).map((e) => e.message_id);
    expect(expired).toContain('old');
    expect(expired).not.toContain('new');
  });

  it('never selects events with no end time', () => {
    addEnding('endless', null);
    expect(q.getExpiredTrackedEvents(7).map((e) => e.message_id)).not.toContain('endless');
  });
});

describe('pending detections', () => {
  it('adds and lists', () => {
    q.addPendingDetection('g1', 'c1', 'd1', 'm1');
    const all = q.getAllPendingDetections();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ guild_id: 'g1', detection_message_id: 'd1', original_message_id: 'm1' });
  });

  it('replaces on conflicting detection id', () => {
    q.addPendingDetection('g1', 'c1', 'd1', 'm1');
    q.addPendingDetection('g1', 'c1', 'd1', 'm2');
    const all = q.getAllPendingDetections();
    expect(all).toHaveLength(1);
    expect(all[0].original_message_id).toBe('m2');
  });

  it('removes and reports whether anything was removed', () => {
    q.addPendingDetection('g1', 'c1', 'd1', 'm1');
    expect(q.removePendingDetection('d1')).toBe(true);
    expect(q.removePendingDetection('d1')).toBe(false);
  });

  it('finds only detections older than 24 hours', () => {
    q.addPendingDetection('g1', 'c1', 'fresh', 'm1');
    getDatabase()
      .prepare(`INSERT INTO pending_detections
        (guild_id, channel_id, detection_message_id, original_message_id, created_at)
        VALUES ('g1','c1','stale','m2', datetime('now','-48 hours'))`)
      .run();

    const expired = q.getExpiredPendingDetections().map((d) => d.detection_message_id);
    expect(expired).toEqual(['stale']);
  });
});

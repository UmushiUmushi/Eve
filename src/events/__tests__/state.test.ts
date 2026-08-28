import { describe, it, expect, beforeEach } from 'vitest';
import type { TrackedEvent, DeleteFlowInfo } from '../../types.js';
import { pendingEvents, pendingDeletions, cleanupTimeouts, startDeleteFlow } from '../state.js';

const tracked: TrackedEvent = {
  id: 1,
  guild_id: 'g1',
  channel_id: 'c1',
  message_id: 'm1',
  thread_id: 't1',
  scheduled_event_id: 'se1',
  rsvp_emoji: '🎟️',
  created_by: 'u1',
  created_at: '2026-06-15 12:00:00',
  event_end: null,
};

const info: DeleteFlowInfo = {
  eventTitle: 'Game Night',
  eventContent: 'Game night at the park',
  authorDisplay: 'Jordan',
  messageUrl: 'https://discord.com/channels/g1/c1/m1',
  eventUrl: 'https://discord.com/events/g1/se1',
};

beforeEach(() => {
  pendingEvents.clear();
  pendingDeletions.clear();
  cleanupTimeouts.clear();
});

describe('startDeleteFlow', () => {
  it('keys the pending deletion by the tracked message id', () => {
    startDeleteFlow(tracked, info);
    expect(pendingDeletions.has('m1')).toBe(true);
    expect(pendingDeletions.get('m1')?.info.eventTitle).toBe('Game Night');
  });

  it('records the detection message when the flow began from a cleanup prompt', () => {
    startDeleteFlow(tracked, info, 'd1');
    expect(pendingDeletions.get('m1')?.detectionMessageId).toBe('d1');
  });

  it('leaves it undefined for the context-menu path, which posts no prompt', () => {
    startDeleteFlow(tracked, info);
    expect(pendingDeletions.get('m1')?.detectionMessageId).toBeUndefined();
  });

  it('replaces an earlier flow for the same message', () => {
    startDeleteFlow(tracked, info, 'd1');
    startDeleteFlow(tracked, { ...info, eventTitle: 'Renamed' });
    expect(pendingDeletions.size).toBe(1);
    expect(pendingDeletions.get('m1')?.info.eventTitle).toBe('Renamed');
    expect(pendingDeletions.get('m1')?.detectionMessageId).toBeUndefined();
  });

  it('keeps flows for different messages independent', () => {
    startDeleteFlow(tracked, info);
    startDeleteFlow({ ...tracked, message_id: 'm2' }, info);
    expect(pendingDeletions.size).toBe(2);
  });
});

describe('the shared maps', () => {
  it('start empty and are separate stores', () => {
    expect(pendingEvents.size).toBe(0);
    expect(pendingDeletions.size).toBe(0);
    expect(cleanupTimeouts.size).toBe(0);
    startDeleteFlow(tracked, info);
    expect(pendingEvents.size).toBe(0);
  });
});

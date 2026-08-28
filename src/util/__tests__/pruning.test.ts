import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';

process.env.EVE_DB_PATH = ':memory:';

const { resetDatabase, closeDatabase, getDatabase } = await import('../../database/connection.js');
const q = await import('../../database/queries.js');
const { startPruning, stopPruning } = await import('../pruning.js');

/** SQLite datetime() format, offset from now by whole days. */
function daysFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().replace('T', ' ').slice(0, 19);
}

function addEvent(messageId: string, eventEnd: string | null) {
  q.addTrackedEvent('g1', 'c1', messageId, `t-${messageId}`, null, '🎟️', 'u1', eventEnd);
}

beforeEach(() => {
  stopPruning();
  resetDatabase();
  getDatabase();
});

afterAll(() => {
  stopPruning();
  closeDatabase();
});

describe('startPruning', () => {
  it('prunes immediately rather than waiting for the first interval', () => {
    addEvent('old', daysFromNow(-30));
    startPruning();
    expect(q.getTrackedEventByMessage('old')).toBeUndefined();
  });

  it('keeps events inside the 7-day window', () => {
    addEvent('recent', daysFromNow(-1));
    addEvent('yesterday', daysFromNow(-6));
    startPruning();
    expect(q.getTrackedEventByMessage('recent')).toBeDefined();
    expect(q.getTrackedEventByMessage('yesterday')).toBeDefined();
  });

  it('keeps future events', () => {
    addEvent('upcoming', daysFromNow(30));
    startPruning();
    expect(q.getTrackedEventByMessage('upcoming')).toBeDefined();
  });

  it('never prunes an event with no end time', () => {
    addEvent('endless', null);
    startPruning();
    expect(q.getTrackedEventByMessage('endless')).toBeDefined();
  });

  it('prunes only what is expired, leaving the rest', () => {
    addEvent('old1', daysFromNow(-30));
    addEvent('old2', daysFromNow(-8));
    addEvent('keep', daysFromNow(-2));
    startPruning();
    expect(q.getTrackedEventByMessage('old1')).toBeUndefined();
    expect(q.getTrackedEventByMessage('old2')).toBeUndefined();
    expect(q.getTrackedEventByMessage('keep')).toBeDefined();
  });

  it('does nothing when there is nothing to prune', () => {
    expect(() => startPruning()).not.toThrow();
  });

  it('survives a database failure rather than crashing the timer', () => {
    // The pruner runs on an interval with no caller to catch a rejection, so a
    // failing query must not escape. Drop the table to make the SELECT throw.
    getDatabase().exec('DROP TABLE tracked_events');
    expect(() => startPruning()).not.toThrow();
    resetDatabase();
    getDatabase();
  });

  it('repeats every six hours, unref\'d so it cannot block shutdown', () => {
    const unref = vi.fn();
    const spy = vi.spyOn(global, 'setInterval').mockReturnValue(
      { unref } as unknown as NodeJS.Timeout,
    );
    startPruning();
    expect(spy).toHaveBeenCalledOnce();
    expect(spy.mock.calls[0][1]).toBe(6 * 60 * 60 * 1000);
    expect(unref).toHaveBeenCalledOnce();
    spy.mockRestore();
  });
});

describe('stopPruning', () => {
  it('clears the interval', () => {
    startPruning();
    const spy = vi.spyOn(global, 'clearInterval');
    stopPruning();
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('is safe to call when pruning was never started', () => {
    expect(() => stopPruning()).not.toThrow();
  });

  it('is safe to call twice', () => {
    startPruning();
    stopPruning();
    expect(() => stopPruning()).not.toThrow();
  });
});

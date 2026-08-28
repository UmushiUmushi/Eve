import { describe, it, expect } from 'vitest';
import { contextLogger, correlationId, log } from '../log.js';

describe('correlationId', () => {
  it('is short enough to quote in a Discord message', () => {
    expect(correlationId()).toHaveLength(8);
  });

  it('is hex', () => {
    expect(correlationId()).toMatch(/^[0-9a-f]{8}$/);
  });

  it('differs between calls', () => {
    const ids = new Set(Array.from({ length: 100 }, () => correlationId()));
    expect(ids.size).toBe(100);
  });
});

describe('contextLogger', () => {
  it('returns a usable logger', () => {
    const child = contextLogger({ guildId: 'g1', userId: 'u1' });
    expect(typeof child.info).toBe('function');
    expect(() => child.info('hello')).not.toThrow();
  });

  it('drops null and undefined context so they do not appear as fields', () => {
    const child = contextLogger({ guildId: 'g1', channelId: null, userId: undefined });
    expect(child.bindings()).toEqual({ guildId: 'g1' });
  });

  it('keeps every field that has a value', () => {
    const child = contextLogger({ guildId: 'g', channelId: 'c', userId: 'u', messageId: 'm' });
    expect(child.bindings()).toEqual({ guildId: 'g', channelId: 'c', userId: 'u', messageId: 'm' });
  });

  it('is silent under test so suites stay readable', () => {
    expect(log.level).toBe('silent');
  });
});

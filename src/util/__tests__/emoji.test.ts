import { describe, it, expect } from 'vitest';
import type { Guild } from 'discord.js';
import { validateEmoji } from '../emoji.js';

/** Minimal stand-in for the parts of Guild that validateEmoji touches. */
function mockGuild(opts: {
  guildEmojiIds?: string[];
  botEmojis?: Record<string, string>; // id -> owning guild name
} = {}): Guild {
  const guildEmojiIds = new Set(opts.guildEmojiIds ?? []);
  const botEmojis = opts.botEmojis ?? {};

  return {
    emojis: { cache: { has: (id: string) => guildEmojiIds.has(id) } },
    client: {
      emojis: {
        cache: {
          get: (id: string) =>
            botEmojis[id] ? { guild: { name: botEmojis[id] } } : undefined,
        },
      },
    },
  } as unknown as Guild;
}

describe('validateEmoji — unicode', () => {
  it('accepts common single emoji', () => {
    for (const e of ['🎟️', '🎉', '🌙', '✅', '🗓️']) {
      expect(validateEmoji(e, mockGuild())).toEqual({ valid: true, warning: null });
    }
  });

  it('accepts a ZWJ sequence', () => {
    expect(validateEmoji('👩‍🚀', mockGuild()).valid).toBe(true);
  });

  it('rejects plain text', () => {
    const result = validateEmoji('rsvp', mockGuild());
    expect(result.valid).toBe(false);
    expect(result.warning).toMatch(/valid emoji/);
  });

  it('rejects an empty string', () => {
    expect(validateEmoji('', mockGuild()).valid).toBe(false);
  });

  it('rejects a bare number', () => {
    expect(validateEmoji('5', mockGuild()).valid).toBe(false);
  });
});

describe('validateEmoji — custom', () => {
  it('accepts an emoji from this server with no warning', () => {
    const guild = mockGuild({ guildEmojiIds: ['123'] });
    expect(validateEmoji('<:party:123>', guild)).toEqual({ valid: true, warning: null });
  });

  it('accepts an animated emoji from this server', () => {
    const guild = mockGuild({ guildEmojiIds: ['123'] });
    expect(validateEmoji('<a:party:123>', guild).valid).toBe(true);
  });

  it('accepts an emoji from another server the bot is in, with a warning', () => {
    const guild = mockGuild({ botEmojis: { '456': 'Other Server' } });
    const result = validateEmoji('<:party:456>', guild);
    expect(result.valid).toBe(true);
    expect(result.warning).toContain('Other Server');
  });

  it('rejects an emoji the bot cannot see', () => {
    const result = validateEmoji('<:party:789>', mockGuild());
    expect(result.valid).toBe(false);
    expect(result.warning).toMatch(/doesn't have access/);
  });

  it('rejects a malformed custom emoji', () => {
    expect(validateEmoji('<:party>', mockGuild()).valid).toBe(false);
    expect(validateEmoji('<::123>', mockGuild()).valid).toBe(false);
  });
});

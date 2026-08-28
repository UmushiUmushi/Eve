import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import type { MessageReaction, User, GuildScheduledEvent } from 'discord.js';

process.env.EVE_DB_PATH = ':memory:';

const { resetDatabase, closeDatabase, getDatabase } = await import('../../database/connection.js');
const q = await import('../../database/queries.js');
const { handleReactionAdd, handleScheduledEventUserAdd } = await import('../rsvp.js');

const RSVP = '🎟️';
let added: string[];
let threadIsThread: boolean;

function track() {
  q.addTrackedEvent('g1', 'c1', 'm1', 't1', 'se1', RSVP, 'u1', null);
}

function guildStub() {
  return {
    channels: {
      fetch: async (id: string) => {
        if (id !== 't1') return null;
        return {
          isThread: () => threadIsThread,
          members: { add: async (uid: string) => { added.push(uid); } },
        };
      },
    },
  };
}

function reactionStub(opts: {
  emojiName?: string | null;
  emojiString?: string;
  messageId?: string;
  partial?: boolean;
  fetchThrows?: boolean;
} = {}): MessageReaction {
  return {
    partial: opts.partial ?? false,
    fetch: async () => { if (opts.fetchThrows) throw new Error('unknown reaction'); },
    emoji: {
      name: opts.emojiName === undefined ? RSVP : opts.emojiName,
      toString: () => opts.emojiString ?? RSVP,
    },
    message: {
      id: opts.messageId ?? 'm1',
      channel: { isTextBased: () => true },
      guild: guildStub(),
    },
  } as unknown as MessageReaction;
}

const user = (id = 'u2', bot = false) => ({ id, bot }) as User;

beforeEach(() => {
  resetDatabase();
  getDatabase();
  added = [];
  threadIsThread = true;
});

afterAll(() => closeDatabase());

describe('handleReactionAdd', () => {
  it('adds the reacting user to the event thread', async () => {
    track();
    await handleReactionAdd(reactionStub(), user());
    expect(added).toEqual(['u2']);
  });

  it('ignores bots', async () => {
    track();
    await handleReactionAdd(reactionStub(), user('bot1', true));
    expect(added).toEqual([]);
  });

  it('ignores messages that are not tracked events', async () => {
    await handleReactionAdd(reactionStub({ messageId: 'unknown' }), user());
    expect(added).toEqual([]);
  });

  it('ignores a different emoji', async () => {
    track();
    await handleReactionAdd(reactionStub({ emojiName: '👍', emojiString: '👍' }), user());
    expect(added).toEqual([]);
  });

  it('matches a custom emoji by its string form when name does not match', async () => {
    q.addTrackedEvent('g1', 'c1', 'm1', 't1', 'se1', '<:party:123>', 'u1', null);
    await handleReactionAdd(
      reactionStub({ emojiName: null, emojiString: '<:party:123>' }),
      user(),
    );
    expect(added).toEqual(['u2']);
  });

  it('resolves a partial reaction before matching', async () => {
    track();
    const reaction = reactionStub({ partial: true });
    const spy = vi.spyOn(reaction, 'fetch');
    await handleReactionAdd(reaction, user());
    expect(spy).toHaveBeenCalled();
    expect(added).toEqual(['u2']);
  });

  it('gives up quietly when a partial reaction cannot be fetched', async () => {
    track();
    await handleReactionAdd(reactionStub({ partial: true, fetchThrows: true }), user());
    expect(added).toEqual([]);
  });

  it('does nothing when the thread is gone', async () => {
    track();
    threadIsThread = false;
    await expect(handleReactionAdd(reactionStub(), user())).resolves.toBeUndefined();
    expect(added).toEqual([]);
  });

  it('never throws when adding to the thread fails', async () => {
    track();
    const reaction = reactionStub();
    (reaction.message.guild as unknown as { channels: { fetch: () => Promise<unknown> } }).channels.fetch =
      async () => { throw new Error('Missing Access'); };
    await expect(handleReactionAdd(reaction, user())).resolves.toBeUndefined();
  });
});

describe('handleScheduledEventUserAdd', () => {
  function eventStub(id = 'se1'): GuildScheduledEvent {
    return {
      id,
      guild: guildStub(),
      client: { guilds: { fetch: async () => guildStub() } },
    } as unknown as GuildScheduledEvent;
  }

  it('adds an interested user to the thread', async () => {
    track();
    await handleScheduledEventUserAdd(eventStub(), user());
    expect(added).toEqual(['u2']);
  });

  it('ignores bots', async () => {
    track();
    await handleScheduledEventUserAdd(eventStub(), user('bot1', true));
    expect(added).toEqual([]);
  });

  it('ignores scheduled events it does not track', async () => {
    track();
    await handleScheduledEventUserAdd(eventStub('other'), user());
    expect(added).toEqual([]);
  });

  it('never throws when the thread is inaccessible', async () => {
    track();
    const event = eventStub();
    (event as unknown as { guild: { channels: { fetch: () => Promise<unknown> } } }).guild.channels.fetch =
      async () => { throw new Error('Missing Access'); };
    await expect(handleScheduledEventUserAdd(event, user())).resolves.toBeUndefined();
  });
});

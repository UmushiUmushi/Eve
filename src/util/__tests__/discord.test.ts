import { describe, it, expect } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import type { Guild, Message } from 'discord.js';
import { extractImageUrl, canManageEvent, resolveDisplayName, stripRoleMentions, EPHEMERAL } from '../discord.js';

function msg(parts: {
  attachments?: { contentType: string | null; url: string }[];
  embeds?: { image?: { url: string }; thumbnail?: { url: string } }[];
}): Message {
  return {
    attachments: {
      find: (fn: (a: { contentType: string | null; url: string }) => boolean) =>
        (parts.attachments ?? []).find(fn),
    },
    embeds: parts.embeds ?? [],
  } as unknown as Message;
}

describe('extractImageUrl', () => {
  it('prefers an image attachment', () => {
    expect(extractImageUrl(msg({
      attachments: [{ contentType: 'image/png', url: 'https://cdn/a.png' }],
      embeds: [{ image: { url: 'https://cdn/embed.png' } }],
    }))).toBe('https://cdn/a.png');
  });

  it('skips non-image attachments', () => {
    expect(extractImageUrl(msg({
      attachments: [{ contentType: 'application/pdf', url: 'https://cdn/a.pdf' }],
    }))).toBeUndefined();
  });

  it('falls back to an embed image', () => {
    expect(extractImageUrl(msg({ embeds: [{ image: { url: 'https://cdn/embed.png' } }] })))
      .toBe('https://cdn/embed.png');
  });

  it('falls back to an embed thumbnail last', () => {
    expect(extractImageUrl(msg({ embeds: [{ thumbnail: { url: 'https://cdn/thumb.png' } }] })))
      .toBe('https://cdn/thumb.png');
  });

  it('returns undefined when there is no image anywhere', () => {
    expect(extractImageUrl(msg({}))).toBeUndefined();
  });

  it('tolerates a partial message with no attachments or embeds', () => {
    expect(extractImageUrl({} as Message)).toBeUndefined();
  });
});

describe('canManageEvent', () => {
  const owner = { user: { id: 'owner' }, memberPermissions: { has: () => false } };
  const mod = { user: { id: 'someone' }, memberPermissions: { has: (p: bigint) => p === PermissionFlagsBits.ManageEvents } };
  const stranger = { user: { id: 'someone' }, memberPermissions: { has: () => false } };

  it('allows the owner', () => {
    expect(canManageEvent(owner, 'owner')).toBe(true);
  });

  it('allows a user with Manage Events', () => {
    expect(canManageEvent(mod, 'owner')).toBe(true);
  });

  it('denies anyone else', () => {
    expect(canManageEvent(stranger, 'owner')).toBe(false);
  });

  it('denies when permissions are unavailable (e.g. outside a guild)', () => {
    expect(canManageEvent({ user: { id: 'someone' }, memberPermissions: null }, 'owner')).toBe(false);
  });
});

describe('resolveDisplayName', () => {
  function guild(opts: { member?: string; user?: string }): Guild {
    return {
      members: {
        fetch: async () => {
          if (!opts.member) throw new Error('Unknown Member');
          return { displayName: opts.member };
        },
      },
      client: {
        users: {
          fetch: async () => {
            if (!opts.user) throw new Error('Unknown User');
            return { displayName: opts.user };
          },
        },
      },
    } as unknown as Guild;
  }

  it('prefers the guild member display name', async () => {
    expect(await resolveDisplayName(guild({ member: 'Nickname', user: 'Global' }), 'u1')).toBe('Nickname');
  });

  it('falls back to the global user when they have left the guild', async () => {
    expect(await resolveDisplayName(guild({ user: 'Global' }), 'u1')).toBe('Global');
  });

  it('falls back to a placeholder when the account is gone entirely', async () => {
    expect(await resolveDisplayName(guild({}), 'u1')).toBe('Unknown user');
  });
});

describe('EPHEMERAL', () => {
  it('uses the flags form rather than the deprecated ephemeral boolean', () => {
    expect(EPHEMERAL).not.toHaveProperty('ephemeral');
    expect(EPHEMERAL.flags).toBeDefined();
  });
});

describe('stripRoleMentions', () => {
  it('removes the trigger role from the front of a message', () => {
    expect(stripRoleMentions("<@&123> Who's up for boardgame night, tonight at 6pm?"))
      .toBe("Who's up for boardgame night, tonight at 6pm?");
  });

  it('removes a mention from mid-sentence without leaving a double space', () => {
    expect(stripRoleMentions('Come along <@&123> tonight')).toBe('Come along tonight');
  });

  it('removes a trailing mention', () => {
    expect(stripRoleMentions('Boardgame night <@&123>')).toBe('Boardgame night');
  });

  it('removes several mentions', () => {
    expect(stripRoleMentions('<@&1> <@&2> Game night <@&3>')).toBe('Game night');
  });

  it('handles a message that is only a mention', () => {
    expect(stripRoleMentions('<@&123>')).toBe('');
  });

  it('leaves user and channel mentions alone', () => {
    // Those are content — a role ping is invocation plumbing.
    expect(stripRoleMentions('<@&1> ask <@999> in <#555>')).toBe('ask <@999> in <#555>');
  });

  it('leaves text with no mentions untouched', () => {
    expect(stripRoleMentions('Game night at 7pm')).toBe('Game night at 7pm');
  });

  it('preserves line structure', () => {
    expect(stripRoleMentions('<@&1> Game night\n\nBring snacks!'))
      .toBe('Game night\n\nBring snacks!');
  });

  it('does not treat a bare @role as a mention', () => {
    // Only the resolved <@&id> form is markup; plain text stays as written.
    expect(stripRoleMentions('ping @Events yourself')).toBe('ping @Events yourself');
  });
});

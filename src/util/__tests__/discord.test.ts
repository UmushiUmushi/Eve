import { describe, it, expect } from 'vitest';
import { PermissionFlagsBits } from 'discord.js';
import type { Guild, Message } from 'discord.js';
import { extractImageUrl, canManageEvent, resolveDisplayName, EPHEMERAL } from '../discord.js';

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

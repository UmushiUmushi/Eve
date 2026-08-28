import { describe, it, expect, vi } from 'vitest';
import { MessageFlags } from 'discord.js';
import { handleInteractionError, EveError, EventExpiredError } from '../errors.js';

type Captured = { reply?: unknown; editReply?: unknown };

function interaction(state: { deferred?: boolean; replied?: boolean; failDeliver?: boolean } = {}) {
  const captured: Captured = {};
  const obj = {
    deferred: state.deferred ?? false,
    replied: state.replied ?? false,
    guildId: 'g1',
    channelId: 'c1',
    user: { id: 'u1' },
    reply: vi.fn(async (payload: unknown) => {
      if (state.failDeliver) throw new Error('Unknown interaction');
      captured.reply = payload;
    }),
    editReply: vi.fn(async (payload: unknown) => {
      if (state.failDeliver) throw new Error('Unknown interaction');
      captured.editReply = payload;
    }),
  };
  return { obj, captured };
}

/** Pull the user-visible string out of either reply shape. */
function shownText(captured: Captured): string {
  if (captured.reply) return (captured.reply as { content: string }).content;
  const components = (captured.editReply as { components: { content: string }[] }).components;
  return components[0].content;
}

describe('handleInteractionError — typed errors', () => {
  it('shows EveError text verbatim, because it is written for users', async () => {
    const { obj, captured } = interaction();
    await handleInteractionError(obj as never, new EventExpiredError());
    expect(shownText(captured)).toContain('This event setup has expired.');
  });

  it('does not attach a correlation reference to a typed error', async () => {
    const { obj, captured } = interaction();
    await handleInteractionError(obj as never, new EveError('Nothing to clean up.'));
    expect(shownText(captured)).not.toContain('reference');
  });

  it('uses Discord subtext formatting', async () => {
    const { obj, captured } = interaction();
    await handleInteractionError(obj as never, new EventExpiredError());
    expect(shownText(captured).startsWith('-# ')).toBe(true);
  });
});

describe('handleInteractionError — untyped errors', () => {
  it('never leaks the internal message to the user', async () => {
    const { obj, captured } = interaction();
    await handleInteractionError(
      obj as never,
      new Error('SQLITE_CANTOPEN: unable to open /app/data/eve.db'),
    );
    const shown = shownText(captured);
    expect(shown).not.toContain('SQLITE_CANTOPEN');
    expect(shown).not.toContain('/app/data');
  });

  it('gives the user a quotable reference instead', async () => {
    const { obj, captured } = interaction();
    await handleInteractionError(obj as never, new Error('ECONNREFUSED http://eve-nlp:24000'));
    expect(shownText(captured)).toMatch(/reference `[0-9a-f]{8}`/);
  });

  it('issues a different reference each time, so reports are distinguishable', async () => {
    const refs = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const { obj, captured } = interaction();
      await handleInteractionError(obj as never, new Error('boom'));
      refs.add(shownText(captured).match(/`([0-9a-f]{8})`/)![1]);
    }
    expect(refs.size).toBe(5);
  });

  it('handles a thrown non-Error value', async () => {
    const { obj, captured } = interaction();
    await handleInteractionError(obj as never, 'just a string');
    expect(shownText(captured)).toMatch(/reference/);
  });
});

describe('handleInteractionError — delivery', () => {
  it('replies ephemerally when the interaction is untouched', async () => {
    const { obj, captured } = interaction();
    await handleInteractionError(obj as never, new EventExpiredError());
    expect(obj.reply).toHaveBeenCalledOnce();
    expect(obj.editReply).not.toHaveBeenCalled();
    expect((captured.reply as { flags: number }).flags).toBe(MessageFlags.Ephemeral);
  });

  it('edits the existing reply when already deferred', async () => {
    const { obj } = interaction({ deferred: true });
    await handleInteractionError(obj as never, new EventExpiredError());
    expect(obj.editReply).toHaveBeenCalledOnce();
    expect(obj.reply).not.toHaveBeenCalled();
  });

  it('edits the existing reply when already replied', async () => {
    const { obj } = interaction({ replied: true });
    await handleInteractionError(obj as never, new EventExpiredError());
    expect(obj.editReply).toHaveBeenCalledOnce();
  });

  it('swallows a delivery failure rather than throwing into the caller', async () => {
    // The interaction token expires after 15 minutes; by then there is nothing
    // left to show the user, and throwing here would mask the original error.
    const { obj } = interaction({ failDeliver: true });
    await expect(handleInteractionError(obj as never, new EventExpiredError()))
      .resolves.toBeUndefined();
  });
});

import { describe, it, expect } from 'vitest';
import { ComponentType, MessageFlags } from 'discord.js';
import type { Message } from 'discord.js';
import type { PendingEvent } from '../../types.js';
import {
  buildPreviewPayload,
  buildDetectionButtons,
  buildEditModal,
  buildPictureModal,
} from '../preview-ui.js';

function pending(overrides: Partial<PendingEvent> = {}): PendingEvent {
  return {
    parsedDetails: {
      title: 'Game Night',
      date: '2026-06-15',
      time: '19:00',
      location: 'Central Park',
      description: 'Game night at Central Park',
      confidence: { title: true, date: true, time: true, location: true },
    },
    emoji: '🎟️',
    timezone: 'America/Vancouver',
    locationType: 'address',
    guildId: 'g1',
    channelId: 'c1',
    originalMessage: {} as Message,
    ...overrides,
  };
}

/** Every TextDisplay string in a payload, flattened. */
function texts(payload: ReturnType<typeof buildPreviewPayload>): string {
  const out: string[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const n = node as { type?: number; content?: string; components?: unknown[] };
    if (n.type === ComponentType.TextDisplay && typeof n.content === 'string') out.push(n.content);
    if (Array.isArray(n.components)) n.components.forEach(walk);
  };
  payload.components.forEach(walk);
  return out.join('\n');
}

/** Every customId reachable from a payload, including inside builders. */
function customIds(payload: ReturnType<typeof buildPreviewPayload>): string[] {
  const json = JSON.stringify(payload.components.map((c) =>
    typeof (c as { toJSON?: () => unknown }).toJSON === 'function'
      ? (c as { toJSON: () => unknown }).toJSON()
      : c,
  ));
  return [...json.matchAll(/"custom_id":"([^"]+)"|"customId":"([^"]+)"/g)]
    .map((m) => m[1] ?? m[2]);
}

describe('buildPreviewPayload — content', () => {
  it('shows every parsed field', () => {
    const t = texts(buildPreviewPayload('m1', pending()));
    expect(t).toContain('Game Night');
    expect(t).toContain('2026-06-15');
    expect(t).toContain('19:00');
    expect(t).toContain('Central Park');
    expect(t).toContain('Pacific Time');
  });

  it('renders a time range with spacing', () => {
    const p = pending();
    p.parsedDetails.time = '19:00-22:00';
    expect(texts(buildPreviewPayload('m1', p))).toContain('19:00 - 22:00');
  });

  it('names the RSVP emoji so the poster knows what members react with', () => {
    expect(texts(buildPreviewPayload('m1', pending({ emoji: '🎉' })))).toContain('🎉');
  });
});

describe('buildPreviewPayload — confidence warnings', () => {
  it('marks each guessed field and adds the summary line', () => {
    const p = pending();
    p.parsedDetails.confidence = { title: false, date: true, time: true, location: true };
    const t = texts(buildPreviewPayload('m1', p));
    expect(t).toContain('⚠️');
    expect(t).toContain('Some fields were guessed');
  });

  it('adds no warnings when everything parsed confidently', () => {
    const t = texts(buildPreviewPayload('m1', pending()));
    expect(t).not.toContain('Some fields were guessed');
  });

  it('does not warn about location when a voice channel is chosen', () => {
    // In voice mode the address confidence flag is irrelevant.
    const p = pending({ locationType: 'voice', voiceChannelId: 'v1' });
    p.parsedDetails.confidence.location = false;
    expect(texts(buildPreviewPayload('m1', p))).not.toContain('Some fields were guessed');
  });
});

describe('buildPreviewPayload — location modes', () => {
  it('renders an address as text', () => {
    expect(texts(buildPreviewPayload('m1', pending()))).toContain('Central Park');
  });

  it('renders a chosen voice channel as a channel mention', () => {
    const t = texts(buildPreviewPayload('m1', pending({ locationType: 'voice', voiceChannelId: 'v9' })));
    expect(t).toContain('<#v9>');
  });

  it('says so when voice mode has no channel yet', () => {
    expect(texts(buildPreviewPayload('m1', pending({ locationType: 'voice' })))).toContain('not selected');
  });

  it('says so when the address is empty', () => {
    const p = pending();
    p.parsedDetails.location = '';
    expect(texts(buildPreviewPayload('m1', p))).toContain('not set');
  });
});

describe('buildPreviewPayload — image accessory', () => {
  it('offers an Add Picture button when there is no image', () => {
    const json = JSON.stringify(buildPreviewPayload('m1', pending()));
    expect(json).toContain('Add Picture');
    expect(json).not.toContain('Change Picture');
  });

  it('shows a thumbnail and offers Change Picture when an image exists', () => {
    const json = JSON.stringify(buildPreviewPayload('m1', pending({ imageUrl: 'https://cdn/a.png' })));
    expect(json).toContain('https://cdn/a.png');
    expect(json).toContain('Change Picture');
    expect(json).not.toContain('Add Picture');
  });
});

describe('buildPreviewPayload — custom ids and flags', () => {
  it('scopes every control to the message id', () => {
    const ids = customIds(buildPreviewPayload('msg123', pending()));
    expect(ids).toEqual(expect.arrayContaining([
      'eve_picture_msg123',
      'eve_loctype_msg123',
      'eve_confirm_msg123',
      'eve_edit_msg123',
      'eve_cancel_msg123',
    ]));
    for (const id of ids) expect(id).toContain('msg123');
  });

  it('defaults to Components v2 only', () => {
    expect(buildPreviewPayload('m1', pending()).flags).toEqual([MessageFlags.IsComponentsV2]);
  });

  it('honours caller-supplied flags', () => {
    const flags = [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2];
    expect(buildPreviewPayload('m1', pending(), flags).flags).toEqual(flags);
  });

  it('preselects the current location type', () => {
    const json = JSON.stringify(buildPreviewPayload('m1', pending({ locationType: 'voice' }))
      .components.map((c) => (typeof (c as { toJSON?: () => unknown }).toJSON === 'function'
        ? (c as { toJSON: () => unknown }).toJSON() : c)));
    // The voice option carries default:true, the address option does not.
    const voiceIdx = json.indexOf('"value":"voice"');
    expect(json.slice(voiceIdx, voiceIdx + 120)).toContain('"default":true');
  });
});

describe('buildDetectionButtons', () => {
  it('offers setup and dismiss, both scoped to the message', () => {
    const json = JSON.stringify(buildDetectionButtons('m7').toJSON());
    expect(json).toContain('eve_setup_m7');
    expect(json).toContain('eve_dismiss_m7');
    expect(json).toContain('Set Up Event');
    expect(json).toContain('Dismiss');
  });
});

describe('buildEditModal', () => {
  it('is addressed to the right message', () => {
    expect(buildEditModal('m1', pending()).toJSON().custom_id).toBe('eve_modal_m1');
  });

  it('prefills the current values', () => {
    const json = JSON.stringify(buildEditModal('m1', pending()).toJSON());
    expect(json).toContain('Game Night');
    expect(json).toContain('2026-06-15');
    expect(json).toContain('19:00');
    expect(json).toContain('Central Park');
  });

  it('offers a text location field in address mode', () => {
    const json = JSON.stringify(buildEditModal('m1', pending()).toJSON());
    expect(json).toContain('"custom_id":"location"');
    expect(json).not.toContain('"custom_id":"voice_channel"');
  });

  it('offers a channel select in voice mode', () => {
    const json = JSON.stringify(buildEditModal('m1', pending({ locationType: 'voice' })).toJSON());
    expect(json).toContain('"custom_id":"voice_channel"');
    expect(json).not.toContain('"custom_id":"location"');
  });

  it('stays within Discord\'s five-component modal limit', () => {
    for (const mode of ['address', 'voice'] as const) {
      const modal = buildEditModal('m1', pending({ locationType: mode })).toJSON();
      expect(modal.components.length).toBeLessThanOrEqual(5);
    }
  });

  it('preselects the event timezone', () => {
    const json = JSON.stringify(buildEditModal('m1', pending({ timezone: 'Asia/Tokyo' })).toJSON());
    const idx = json.indexOf('"value":"Asia/Tokyo"');
    expect(idx).toBeGreaterThan(-1);
    expect(json.slice(idx, idx + 120)).toContain('"default":true');
  });
});

describe('buildPictureModal', () => {
  it('is addressed to the right message and asks for one file', () => {
    const modal = buildPictureModal('m1').toJSON();
    expect(modal.custom_id).toBe('eve_picmodal_m1');
    expect(JSON.stringify(modal)).toContain('"custom_id":"picture"');
  });
});

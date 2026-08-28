import {
  TextChannel,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  Message,
  ThreadAutoArchiveDuration,
} from 'discord.js';
import { PendingEvent } from '../types.js';
import { addTrackedEvent, getTrackedEventByMessage } from '../database/queries.js';
import {
  AlreadyTrackedError,
  EventCreationError,
  ThreadExistsError,
  ThreadCreationError,
  extractDiscordErrorDetail,
} from '../util/errors.js';
import { computeEventWindow } from './timing.js';
import { contextLogger } from '../util/log.js';
import { stripRoleMentions } from '../util/discord.js';

export interface CreateEventResult {
  threadId: string;
  threadUrl: string;
  scheduledEventId: string;
  warnings: string[];
}

const MAX_DESCRIPTION_BODY = 800;

/**
 * The scheduled event description: the original message, a relative timestamp,
 * and once the thread exists, a link to it.
 *
 * Mentions are stripped before truncating, so the 800-character budget is spent
 * on content rather than on markup the reader never sees.
 */
export function buildEventDescription(
  messageContent: string,
  startUnix: number,
  threadUrl?: string,
): string {
  const body = stripRoleMentions(messageContent).substring(0, MAX_DESCRIPTION_BODY);
  const lines = body ? [body, '', `<t:${startUnix}:R>`] : [`<t:${startUnix}:R>`];
  if (threadUrl) lines.push(`[Go to Thread](${threadUrl})`);
  return lines.join('\n');
}

export function formatCreateResult(threadUrl: string, warnings: string[]): string {
  if (warnings.length === 0) {
    return `-# ✅ Event created — [Jump to thread](${threadUrl})`;
  }
  const warningLines = warnings.map((w) => `-# • ${w}`).join('\n');
  return `-# ✅ Event created with warnings:\n${warningLines}\n-# [Jump to thread](${threadUrl})`;
}

export async function createEvent(
  originalMessage: Message,
  pending: PendingEvent,
): Promise<CreateEventResult> {
  const { parsedDetails, emoji, timezone, guildId } = pending;
  const channel = originalMessage.channel as TextChannel;
  const guild = originalMessage.guild!;
  const warnings: string[] = [];
  const log = contextLogger({ guildId, channelId: channel.id, messageId: originalMessage.id });

  // 1. Validate — reject if already tracked
  if (getTrackedEventByMessage(originalMessage.id)) {
    throw new AlreadyTrackedError();
  }

  // 2. Compute event times
  const { startTime, endTime } = computeEventWindow(parsedDetails.date, parsedDetails.time, timezone);
  const eventEndUtc = endTime.toISOString();
  const startUnix = Math.floor(startTime.getTime() / 1000);

  // 3. Fetch event image if provided (non-fatal if it fails)
  let image: Buffer | undefined;
  if (pending.imageUrl) {
    try {
      const res = await fetch(pending.imageUrl);
      if (res.ok) image = Buffer.from(await res.arrayBuffer());
    } catch (err) {
      log.warn({ err }, 'Failed to fetch event image');
      warnings.push(`⚠️ Failed to fetch event image — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 4. Create scheduled event FIRST — if this fails, the whole flow fails
  let scheduledEventId: string;
  let eventUrl: string;

  try {
    const description = buildEventDescription(parsedDetails.description, startUnix);
    const common = {
      name: parsedDetails.title,
      description,
      scheduledStartTime: startTime,
      scheduledEndTime: endTime,
      privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
      image,
    };

    const scheduledEvent = pending.locationType === 'voice' && pending.voiceChannelId
      ? await guild.scheduledEvents.create({
          ...common,
          entityType: GuildScheduledEventEntityType.Voice,
          channel: pending.voiceChannelId,
        })
      : await guild.scheduledEvents.create({
          ...common,
          entityType: GuildScheduledEventEntityType.External,
          entityMetadata: { location: parsedDetails.location || `#${channel.name}` },
        });

    scheduledEventId = scheduledEvent.id;
    eventUrl = scheduledEvent.url;
  } catch (err) {
    log.error({ err }, 'Scheduled event creation failed');
    const raw = err instanceof Error ? err.message : String(err);
    throw new EventCreationError(extractDiscordErrorDetail(raw));
  }

  // 5. Create thread — only after scheduled event succeeds
  let thread;
  try {
    thread = await originalMessage.startThread({
      name: `🗓️ ${parsedDetails.title}`,
      autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
    });
  } catch (err) {
    log.error({ err, scheduledEventId }, 'Thread creation failed after scheduled event was created');
    const detail = err instanceof Error ? err.message : String(err);
    if ((err as { code?: number })?.code === 160004 || detail.includes('thread')) {
      throw new ThreadExistsError(detail);
    }
    throw new ThreadCreationError(detail);
  }

  // 6. Record the event as soon as both durable Discord objects exist.
  //
  // This used to run after the reaction and description edit. Every cleanup
  // path keys off this row, so a crash between thread creation and the insert
  // left a live scheduled event and thread that nothing could ever reconcile.
  // The remaining steps are all non-critical and only add warnings.
  addTrackedEvent(
    guildId,
    channel.id,
    originalMessage.id,
    thread.id,
    scheduledEventId,
    emoji,
    originalMessage.author.id,
    eventEndUtc,
  );

  // 7. Update scheduled event description with thread link now that we have the thread ID
  try {
    const updatedDescription = buildEventDescription(
      parsedDetails.description,
      startUnix,
      `https://discord.com/channels/${guildId}/${thread.id}`,
    );
    await guild.scheduledEvents.edit(scheduledEventId, { description: updatedDescription });
  } catch (err) {
    log.warn({ err, scheduledEventId }, 'Could not add thread link to scheduled event description');
  }

  // 8. Post summary in the thread
  if (eventUrl) {
    try {
      await thread.send(`-# [Scheduled Event](${eventUrl})`);
    } catch (err) {
      log.warn({ err, threadId: thread.id }, 'Could not post scheduled event link in thread');
      warnings.push(`⚠️ Could not post the event link in the thread — ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 9. React to the original message with the RSVP emoji
  try {
    await originalMessage.react(emoji);
  } catch (err) {
    log.warn({ err, emoji }, 'Failed to add RSVP reaction');
    warnings.push(`⚠️ Failed to add RSVP reaction — ${err instanceof Error ? err.message : String(err)}`);
  }

  // 10. Retroactive RSVP: add users who already reacted with the emoji before event creation
  try {
    const reaction = originalMessage.reactions.cache.find(
      (r) => r.emoji.name === emoji || r.emoji.toString() === emoji,
    );
    if (reaction) {
      const users = await reaction.users.fetch();
      for (const [userId, user] of users) {
        if (user.bot) continue;
        try {
          await thread.members.add(userId);
        } catch (err) {
          log.debug({ err, userId }, 'Could not add pre-existing reactor to thread');
        }
      }
    }
  } catch (err) {
    log.warn({ err }, 'Failed to process retroactive reactions');
    warnings.push(`⚠️ Failed to process retroactive reactions — ${err instanceof Error ? err.message : String(err)}`);
  }

  return {
    threadId: thread.id,
    threadUrl: `https://discord.com/channels/${guildId}/${thread.id}`,
    scheduledEventId,
    warnings,
  };
}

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

export interface CreateEventResult {
  threadId: string;
  threadUrl: string;
  scheduledEventId: string;
  warnings: string[];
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

  // 1. Validate — reject if already tracked
  if (getTrackedEventByMessage(originalMessage.id)) {
    throw new AlreadyTrackedError();
  }

  // 2. Compute event times
  const { startTimeStr, endTimeStr } = parseTimeRange(parsedDetails.time);
  const startTime = toUTC(parsedDetails.date, startTimeStr, timezone);
  const endTime = endTimeStr
    ? toUTC(parsedDetails.date, endTimeStr, timezone)
    : new Date(startTime.getTime() + 2 * 60 * 60 * 1000); // +2 hours default
  const eventEndUtc = endTime.toISOString();

  // 3. Create scheduled event FIRST — if this fails, the whole flow fails
  let scheduledEventId: string;
  let eventUrl: string;

  const startUnix = Math.floor(startTime.getTime() / 1000);

  // Fetch event image if provided (non-fatal if it fails)
  let image: Buffer | undefined;
  if (pending.imageUrl) {
    try {
      const res = await fetch(pending.imageUrl);
      if (res.ok) image = Buffer.from(await res.arrayBuffer());
    } catch (err) {
      warnings.push(`\u26a0\ufe0f Failed to fetch event image \u2014 ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  try {
    let scheduledEvent;
    if (pending.locationType === 'voice' && pending.voiceChannelId) {
      scheduledEvent = await guild.scheduledEvents.create({
        name: parsedDetails.title,
        description: `${parsedDetails.description.substring(0, 800)}\n\n<t:${startUnix}:R>`,
        scheduledStartTime: startTime,
        scheduledEndTime: endTime,
        privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
        entityType: GuildScheduledEventEntityType.Voice,
        channel: pending.voiceChannelId,
        image,
      });
    } else {
      scheduledEvent = await guild.scheduledEvents.create({
        name: parsedDetails.title,
        description: `${parsedDetails.description.substring(0, 800)}\n\n<t:${startUnix}:R>`,
        scheduledStartTime: startTime,
        scheduledEndTime: endTime,
        privacyLevel: GuildScheduledEventPrivacyLevel.GuildOnly,
        entityType: GuildScheduledEventEntityType.External,
        entityMetadata: {
          location: parsedDetails.location || `#${channel.name}`,
        },
        image,
      });
    }

    scheduledEventId = scheduledEvent.id;
    eventUrl = scheduledEvent.url;
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    throw new EventCreationError(extractDiscordErrorDetail(raw));
  }

  // 4. Create thread — only after scheduled event succeeds
  let thread;
  try {
    thread = await originalMessage.startThread({
      name: `\ud83d\uddd3\ufe0f ${parsedDetails.title}`,
      autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    if ((err as any)?.code === 160004 || detail.includes('thread')) {
      throw new ThreadExistsError(detail);
    }
    throw new ThreadCreationError(detail);
  }

  // Update scheduled event description with thread link now that we have the thread ID
  try {
    const updatedDescription = `${parsedDetails.description.substring(0, 800)}\n\n<t:${startUnix}:R>\n[Go to Thread](https://discord.com/channels/${guildId}/${thread.id})`;
    await guild.scheduledEvents.edit(scheduledEventId, { description: updatedDescription });
  } catch {
    // Non-fatal — description just won't have thread link
  }

  // 5. Post summary in the thread
  if (eventUrl) await thread.send(`-# [Scheduled Event](${eventUrl})`);

  // 6. React to the original message with the RSVP emoji
  try {
    await originalMessage.react(emoji);
  } catch (err) {
    warnings.push(`\u26a0\ufe0f Failed to add RSVP reaction \u2014 ${err instanceof Error ? err.message : String(err)}`);
  }

  // 7. Save to database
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

  // 8. Retroactive RSVP: add users who already reacted with the emoji before event creation
  try {
    const reaction = originalMessage.reactions.cache.find(
      (r) => r.emoji.name === emoji || r.emoji.toString() === emoji,
    );
    if (reaction) {
      const users = await reaction.users.fetch();
      for (const [userId, user] of users) {
        if (!user.bot) {
          try {
            await thread.members.add(userId);
          } catch {
            // User may not have access to the thread
          }
        }
      }
    }
  } catch (err) {
    warnings.push(`\u26a0\ufe0f Failed to process retroactive reactions \u2014 ${err instanceof Error ? err.message : String(err)}`);
  }

  return {
    threadId: thread.id,
    threadUrl: `https://discord.com/channels/${guildId}/${thread.id}`,
    scheduledEventId,
    warnings,
  };
}

function parseTimeRange(time: string): { startTimeStr: string; endTimeStr: string | null } {
  if (time.includes('-')) {
    const [start, end] = time.split('-').map((t) => t.trim());
    return { startTimeStr: start, endTimeStr: end };
  }
  return { startTimeStr: time, endTimeStr: null };
}

function toUTC(dateStr: string, timeStr: string, timezone: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number);
  const [hour, minute] = timeStr.split(':').map(Number);

  // Treat the desired local time as if it were UTC (initial guess)
  const guessUtc = Date.UTC(year, month - 1, day, hour, minute);

  // Find what local time that UTC instant maps to in the target timezone
  const inTz = new Date(guessUtc).toLocaleString('en-US', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false,
  });

  const match = inTz.match(/(\d+)\/(\d+)\/(\d+),?\s+(\d+):(\d+):(\d+)/);
  if (!match) return new Date(guessUtc);

  const tzLocal = Date.UTC(
    parseInt(match[3]), parseInt(match[1]) - 1, parseInt(match[2]),
    parseInt(match[4]) % 24, parseInt(match[5]), parseInt(match[6]),
  );

  // offset = how the timezone shifts from UTC (negative for west, positive for east)
  // Desired UTC = guessUtc - offset
  const offset = tzLocal - guessUtc;
  return new Date(guessUtc - offset);
}

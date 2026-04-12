import {
  TextChannel,
  GuildScheduledEventEntityType,
  GuildScheduledEventPrivacyLevel,
  Message,
  ThreadAutoArchiveDuration,
} from 'discord.js';
import { PendingEvent } from '../types/index.js';
import { addTrackedEvent } from '../config/database.js';

export async function createEvent(
  originalMessage: Message,
  pending: PendingEvent,
): Promise<{ threadId: string; threadUrl: string; scheduledEventId: string | null }> {
  const { parsedDetails, emoji, timezone, guildId } = pending;
  const channel = originalMessage.channel as TextChannel;
  const guild = originalMessage.guild!;

  // 1. Create a thread on the original message
  const thread = await originalMessage.startThread({
    name: `🗓️ ${parsedDetails.title}`,
    autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
  });

  // 2. Compute event times
  const { startTimeStr, endTimeStr } = parseTimeRange(parsedDetails.time);
  const startTime = toUTC(parsedDetails.date, startTimeStr, timezone);
  const endTime = endTimeStr
    ? toUTC(parsedDetails.date, endTimeStr, timezone)
    : new Date(startTime.getTime() + 2 * 60 * 60 * 1000); // +2 hours default
  const eventEndUtc = endTime.toISOString();

  // 3. Create a Discord Scheduled Event
  let scheduledEventId: string | null = null;
  let eventUrl = '';

  try {
    const startUnix = Math.floor(startTime.getTime() / 1000);
    const description = `${parsedDetails.description.substring(0, 800)}\n\n<t:${startUnix}:R>\n[Original Post](${originalMessage.url})`;

    // Fetch event image if provided
    let image: Buffer | undefined;
    if (pending.imageUrl) {
      try {
        const res = await fetch(pending.imageUrl);
        if (res.ok) image = Buffer.from(await res.arrayBuffer());
      } catch (err) {
        console.error('Failed to fetch event image:', err);
      }
    }

    let scheduledEvent;
    if (pending.locationType === 'voice' && pending.voiceChannelId) {
      scheduledEvent = await guild.scheduledEvents.create({
        name: parsedDetails.title,
        description,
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
        description,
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
    console.error('Failed to create scheduled event (continuing with thread):', err);
  }

  // 3. Post summary in the thread
  if (eventUrl) await thread.send(`-# [Scheduled Event](${eventUrl})`);

  // 4. React to the original message with the RSVP emoji
  try {
    await originalMessage.react(emoji);
  } catch (err) {
    console.error('Failed to add RSVP reaction:', err);
  }

  // 5. Save to database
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

  return {
    threadId: thread.id,
    threadUrl: `https://discord.com/channels/${guildId}/${thread.id}`,
    scheduledEventId,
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

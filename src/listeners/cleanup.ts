import { Message, PartialMessage, GuildScheduledEvent, PartialGuildScheduledEvent } from 'discord.js';
import {
  getTrackedEventByMessage,
  getTrackedEventByScheduledEvent,
  removeTrackedEvent,
  clearScheduledEventId,
} from '../config/database.js';

/**
 * When a message is deleted, check if it's a tracked event.
 * If the scheduled event is also gone (null), remove the row entirely.
 * If the scheduled event still exists, keep tracking (the event is still live).
 */
export async function handleMessageDelete(message: Message | PartialMessage): Promise<void> {
  const tracked = getTrackedEventByMessage(message.id);
  if (!tracked) return;

  if (!tracked.scheduled_event_id) {
    // No scheduled event — nothing left to track
    removeTrackedEvent(tracked.message_id);
    return;
  }

  // Check if the scheduled event still exists
  try {
    const guild = message.guild ?? (message.client.guilds.cache.get(tracked.guild_id));
    if (guild) {
      await guild.scheduledEvents.fetch(tracked.scheduled_event_id);
      // Scheduled event still exists — keep the row (someone might still RSVP via the event)
      return;
    }
  } catch {
    // Scheduled event is gone too
  }

  removeTrackedEvent(tracked.message_id);
}

/**
 * When a scheduled event is deleted, clear its ID from the tracked event.
 * If the message is also gone, remove the row entirely.
 */
export async function handleScheduledEventDelete(
  event: GuildScheduledEvent | PartialGuildScheduledEvent,
): Promise<void> {
  const tracked = getTrackedEventByScheduledEvent(event.id);
  if (!tracked) return;

  // Check if the original message still exists
  try {
    const guild = event.guild ?? event.client.guilds.cache.get(tracked.guild_id);
    if (guild) {
      const channel = await guild.channels.fetch(tracked.channel_id);
      if (channel?.isTextBased() && 'messages' in channel) {
        await channel.messages.fetch(tracked.message_id);
        // Message still exists — just clear the scheduled event reference
        clearScheduledEventId(tracked.message_id);
        return;
      }
    }
  } catch {
    // Message is gone too
  }

  removeTrackedEvent(tracked.message_id);
}

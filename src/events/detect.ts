import { Message, PartialMessage } from 'discord.js';
import {
  isWatchedChannel,
  getTriggerRole,
  getGuildConfig,
  addPendingDetection,
  removePendingDetection,
  getTrackedEventByMessage,
  removeTrackedEvent,
} from '../database/queries.js';
import { parseEventMessage } from '../parser/event-parser.js';
import { pendingEvents, pendingDeletions, cleanupTimeouts, startDeleteFlow } from './state.js';
import { buildDetectionButtons } from './preview-ui.js';
import { buildCleanupButtons } from './delete.js';
import { extractImageUrl, resolveDisplayName } from '../util/discord.js';
import { contextLogger } from '../util/log.js';

const CLEANUP_DELAY_MS = 24 * 60 * 60 * 1000; // 24 hours

// ==============================
// Detection message lifecycle
// ==============================

/**
 * Schedule auto-deletion of a detection message after 24 hours.
 * The onExpire callback runs when the timeout fires to clean up in-memory state.
 */
export function scheduleCleanup(key: string, detectionMessage: Message, onExpire: () => void): void {
  const timeout = setTimeout(async () => {
    try {
      await detectionMessage.delete();
    } catch (err) {
      contextLogger({ messageId: key }).debug({ err }, 'Detection message already gone at expiry');
    }
    onExpire();
    cleanupTimeouts.delete(key);
  }, CLEANUP_DELAY_MS);

  cleanupTimeouts.set(key, timeout);
}

export function cancelCleanup(key: string): void {
  const timeout = cleanupTimeouts.get(key);
  if (timeout) {
    clearTimeout(timeout);
    cleanupTimeouts.delete(key);
  }
}

// ==============================
// Event creation detection
// ==============================

export async function handleMessage(message: Message): Promise<void> {
  if (message.author.bot) return;
  if (!message.guild) return;

  const guildId = message.guild.id;
  const channelId = message.channel.id;

  if (!isWatchedChannel(guildId, channelId)) return;

  const triggerRoleId = getTriggerRole(guildId);
  if (!triggerRoleId) return;

  if (!message.mentions.roles.has(triggerRoleId)) return;

  // Only users with Create Events permission can trigger detection
  if (!message.member?.permissions.has('CreateEvents')) return;

  // Skip if this message already has a tracked event
  if (getTrackedEventByMessage(message.id)) return;

  const log = contextLogger({ guildId, channelId, messageId: message.id, userId: message.author.id });
  const config = getGuildConfig(guildId);

  let parsed;
  try {
    parsed = await parseEventMessage(message.content, config.timezone, message.member?.displayName);
  } catch (err) {
    // The NLP sidecar is down or slow. Staying silent is correct — this is an
    // ordinary channel message, and an error reply would be noise — but it must
    // be visible to the operator, since every detection is failing.
    log.error({ err }, 'Event parsing failed; skipping detection');
    return;
  }

  const detectionMessage = await message.reply({
    content: `-# 🌙 Event detected — <@${message.author.id}> and mods can set this up.`,
    components: [buildDetectionButtons(message.id)],
  });

  pendingEvents.set(message.id, {
    parsedDetails: parsed,
    emoji: config.default_emoji,
    timezone: config.timezone,
    locationType: 'address',
    guildId,
    channelId,
    originalMessage: message,
    detectionMessageId: detectionMessage.id,
    imageUrl: extractImageUrl(message),
  });

  addPendingDetection(guildId, channelId, detectionMessage.id, message.id);

  scheduleCleanup(message.id, detectionMessage, () => {
    pendingEvents.delete(message.id);
    removePendingDetection(detectionMessage.id);
  });

  log.info({ title: parsed.title, confidence: parsed.confidence }, 'Event detected');
}

// ==============================
// Event deletion detection
// ==============================

/**
 * When a tracked event's message is deleted:
 * - If scheduled event still exists → post cleanup prompt with event details
 * - If scheduled event is already gone → orphan cleanup (silent DB removal)
 */
export async function handleMessageDelete(message: Message | PartialMessage): Promise<void> {
  const tracked = getTrackedEventByMessage(message.id);
  if (!tracked) return;

  const log = contextLogger({
    guildId: tracked.guild_id,
    channelId: tracked.channel_id,
    messageId: tracked.message_id,
  });

  // If scheduled event was already cleared, nothing meaningful to clean up — orphan flow
  if (!tracked.scheduled_event_id) {
    removeTrackedEvent(tracked.message_id);
    log.info('Tracked message deleted with no scheduled event; removed tracking');
    return;
  }

  try {
    const guild = message.guild ?? message.client.guilds.cache.get(tracked.guild_id);
    if (!guild) {
      removeTrackedEvent(tracked.message_id);
      log.warn('Guild unavailable while handling message delete; removed tracking');
      return;
    }

    // Try to fetch the scheduled event for its details
    let eventName: string;
    let eventDescription: string;

    try {
      const scheduledEvent = await guild.scheduledEvents.fetch(tracked.scheduled_event_id);
      eventName = scheduledEvent.name;
      eventDescription = scheduledEvent.description ?? 'No description available';
    } catch (err) {
      // Scheduled event is also gone — orphan cleanup
      removeTrackedEvent(tracked.message_id);
      log.info({ err }, 'Scheduled event also gone; removed tracking');
      return;
    }

    const channel = await guild.channels.fetch(tracked.channel_id);
    if (!channel?.isTextBased() || !('send' in channel)) {
      removeTrackedEvent(tracked.message_id);
      log.warn('Channel not postable; removed tracking without prompting');
      return;
    }

    const detectionMsg = await channel.send({
      content: '-# 🗑️ A tracked event message was deleted — Clean up the associated thread and scheduled event?',
      components: [buildCleanupButtons(tracked.message_id)],
      allowedMentions: { users: [] },
    });

    startDeleteFlow(tracked, {
      eventTitle: eventName,
      eventContent: eventDescription,
      authorDisplay: await resolveDisplayName(guild, tracked.created_by),
      messageUrl: null,
      eventUrl: `https://discord.com/events/${tracked.guild_id}/${tracked.scheduled_event_id}`,
    }, detectionMsg.id);

    addPendingDetection(tracked.guild_id, tracked.channel_id, detectionMsg.id, tracked.message_id);

    scheduleCleanup(tracked.message_id, detectionMsg, () => {
      pendingDeletions.delete(tracked.message_id);
      removePendingDetection(detectionMsg.id);
    });

    log.info('Posted cleanup prompt for deleted event message');
  } catch (err) {
    // If we can't post the prompt, fall back to silent cleanup
    log.error({ err }, 'Failed to post cleanup prompt; removed tracking');
    removeTrackedEvent(tracked.message_id);
  }
}

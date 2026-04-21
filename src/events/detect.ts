import {
  Message,
  PartialMessage,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js';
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
    } catch {
      // Message may already be deleted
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

  const config = getGuildConfig(guildId);
  const parsed = await parseEventMessage(message.content, config.timezone, message.member?.displayName);

  const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`eve_setup_${message.id}`)
      .setLabel('Set Up Event')
      .setEmoji('📌')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`eve_dismiss_${message.id}`)
      .setLabel('Dismiss')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Secondary),
  );

  const detectionMessage = await message.reply({
    content: `-# 🌙 Event detected — <@${message.author.id}> and mods can set this up.`,
    components: [row],
  });

  const imageUrl =
    message.attachments.find((a) => a.contentType?.startsWith('image/'))?.url ??
    message.embeds.find((e) => e.image)?.image?.url ??
    message.embeds.find((e) => e.thumbnail)?.thumbnail?.url;

  pendingEvents.set(message.id, {
    parsedDetails: parsed,
    emoji: config.default_emoji,
    timezone: config.timezone,
    locationType: 'address',
    guildId,
    channelId,
    originalMessage: message,
    detectionMessageId: detectionMessage.id,
    imageUrl,
  });

  addPendingDetection(guildId, channelId, detectionMessage.id, message.id);

  scheduleCleanup(message.id, detectionMessage, () => {
    pendingEvents.delete(message.id);
  });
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

  // If scheduled event was already cleared, nothing meaningful to clean up — orphan flow
  if (!tracked.scheduled_event_id) {
    removeTrackedEvent(tracked.message_id);
    return;
  }

  try {
    const guild = message.guild ?? message.client.guilds.cache.get(tracked.guild_id);
    if (!guild) {
      removeTrackedEvent(tracked.message_id);
      return;
    }

    // Try to fetch the scheduled event for its details
    let eventName: string;
    let eventDescription: string;

    try {
      const scheduledEvent = await guild.scheduledEvents.fetch(tracked.scheduled_event_id);
      eventName = scheduledEvent.name;
      eventDescription = scheduledEvent.description ?? 'No description available';
    } catch {
      // Scheduled event is also gone — orphan cleanup
      removeTrackedEvent(tracked.message_id);
      return;
    }

    const channel = await guild.channels.fetch(tracked.channel_id);
    if (!channel?.isTextBased() || !('send' in channel)) {
      removeTrackedEvent(tracked.message_id);
      return;
    }

    // Post public cleanup prompt
    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`eve_delcleanup_${tracked.message_id}`)
        .setLabel('Clean Up')
        .setEmoji('🧹')
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`eve_deldismiss_${tracked.message_id}`)
        .setLabel('Dismiss')
        .setEmoji('❌')
        .setStyle(ButtonStyle.Secondary),
    );

    const detectionMsg = await channel.send({
      content: '-# 🗑️ A tracked event message was deleted — Clean up the associated thread and scheduled event?',
      components: [row],
      allowedMentions: { users: [] },
    });

    // Get author display name
    let authorDisplay = 'Unknown user';
    try {
      const member = await guild.members.fetch(tracked.created_by);
      authorDisplay = member.displayName;
    } catch {
      try {
        const user = await guild.client.users.fetch(tracked.created_by);
        authorDisplay = user.displayName;
      } catch {
        // Fall back to "Unknown user"
      }
    }

    startDeleteFlow(tracked, {
      eventTitle: eventName,
      eventContent: eventDescription,
      authorDisplay,
      messageUrl: null,
      eventUrl: `https://discord.com/events/${tracked.guild_id}/${tracked.scheduled_event_id}`,
    }, detectionMsg.id);

    addPendingDetection(tracked.guild_id, tracked.channel_id, detectionMsg.id, tracked.message_id);

    scheduleCleanup(tracked.message_id, detectionMsg, () => {
      pendingDeletions.delete(tracked.message_id);
      removePendingDetection(detectionMsg.id);
    });
  } catch {
    // If we can't post the prompt, fall back to silent cleanup
    removeTrackedEvent(tracked.message_id);
  }
}


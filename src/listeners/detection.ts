import {
  Message,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
} from 'discord.js';
import { isWatchedChannel, getTriggerRole, getGuildConfig, addPendingDetection } from '../config/database.js';
import { parseEventMessage } from '../parsers/event-parser.js';
import { PendingEvent } from '../types/index.js';

// In-memory store of pending events, keyed by original message ID
export const pendingEvents = new Map<string, PendingEvent>();

// Timeout handles for auto-deleting detection messages
export const cleanupTimeouts = new Map<string, NodeJS.Timeout>();

const CLEANUP_DELAY_MS = 24 * 60 * 60 * 1000; // 24 hours

export async function handleMessage(message: Message): Promise<void> {
  if (message.author.bot) return;
  if (!message.guild) return;

  const guildId = message.guild.id;
  const channelId = message.channel.id;

  if (!isWatchedChannel(guildId, channelId)) return;

  const triggerRoleId = getTriggerRole(guildId);
  if (!triggerRoleId) return;

  // Check if the message mentions the trigger role
  if (!message.mentions.roles.has(triggerRoleId)) return;

  // Parse the event in the background
  const config = getGuildConfig(guildId);
  const parsed = parseEventMessage(message.content, config.timezone, message.member?.displayName);

  // Send the public detection message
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
    content: '-# 🌙 Event detected — Poster and mods can set this up.',
    components: [row],
  });

  // Extract first image from attachments or embeds
  const imageUrl =
    message.attachments.find((a) => a.contentType?.startsWith('image/'))?.url ??
    message.embeds.find((e) => e.image)?.image?.url ??
    message.embeds.find((e) => e.thumbnail)?.thumbnail?.url;

  // Store pending event data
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

  // Save to DB for restart recovery
  addPendingDetection(guildId, channelId, detectionMessage.id, message.id);

  // Schedule auto-cleanup after 24 hours
  scheduleCleanup(message.id, detectionMessage);
}

export function scheduleCleanup(originalMessageId: string, detectionMessage: Message): void {
  const timeout = setTimeout(async () => {
    try {
      await detectionMessage.delete();
    } catch {
      // Message may already be deleted
    }
    pendingEvents.delete(originalMessageId);
    cleanupTimeouts.delete(originalMessageId);
  }, CLEANUP_DELAY_MS);

  cleanupTimeouts.set(originalMessageId, timeout);
}

export function cancelCleanup(originalMessageId: string): void {
  const timeout = cleanupTimeouts.get(originalMessageId);
  if (timeout) {
    clearTimeout(timeout);
    cleanupTimeouts.delete(originalMessageId);
  }
}

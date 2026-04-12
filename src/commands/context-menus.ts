import {
  ContextMenuCommandBuilder,
  ApplicationCommandType,
  MessageContextMenuCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import { getGuildConfig, getTrackedEventByMessage, removeTrackedEvent } from '../config/database.js';
import { parseEventMessage } from '../parsers/event-parser.js';
import { pendingEvents } from '../listeners/detection.js';
import { buildPreviewPayload } from '../listeners/event-creation.js';

export const createEventContextMenu = new ContextMenuCommandBuilder()
  .setName('Create Event')
  .setType(ApplicationCommandType.Message);

export const deleteEventContextMenu = new ContextMenuCommandBuilder()
  .setName('Delete Event')
  .setType(ApplicationCommandType.Message)
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageEvents);

export async function handleDeleteEventContextMenu(
  interaction: MessageContextMenuCommandInteraction,
): Promise<void> {
  if (!interaction.guild) {
    await interaction.reply({ content: '-# This command can only be used in a server.', ephemeral: true });
    return;
  }

  const message = interaction.targetMessage;
  const tracked = getTrackedEventByMessage(message.id);

  if (!tracked) {
    await interaction.reply({ content: '-# This message is not a tracked event.', ephemeral: true });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });

  const results: string[] = [];

  // Delete the scheduled event
  if (tracked.scheduled_event_id) {
    try {
      const scheduledEvent = await interaction.guild.scheduledEvents.fetch(tracked.scheduled_event_id);
      await scheduledEvent.delete();
      results.push('Scheduled event deleted');
    } catch {
      results.push('Scheduled event already deleted or inaccessible');
    }
  }

  // Delete the thread
  try {
    const thread = await interaction.guild.channels.fetch(tracked.thread_id);
    if (thread?.isThread()) {
      await thread.delete();
      results.push('Thread deleted');
    }
  } catch {
    results.push('Thread already deleted or inaccessible');
  }

  // Delete the original message
  try {
    const channel = await interaction.guild.channels.fetch(tracked.channel_id);
    if (channel?.isTextBased() && 'messages' in channel) {
      const msg = await channel.messages.fetch(tracked.message_id);
      await msg.delete();
      results.push('Message deleted');
    }
  } catch {
    results.push('Message already deleted or inaccessible');
  }

  // Remove from database
  removeTrackedEvent(tracked.message_id);

  await interaction.editReply({
    content: `-# ✅ Event cleaned up:\n${results.map((r) => `-# • ${r}`).join('\n')}`,
  });
}

export async function handleCreateEventContextMenu(
  interaction: MessageContextMenuCommandInteraction,
): Promise<void> {
  if (!interaction.guild) {
    await interaction.reply({ content: '-# This command can only be used in a server.', ephemeral: true });
    return;
  }

  const message = interaction.targetMessage;

  if (message.author.bot) {
    await interaction.reply({ content: '-# Cannot create an event from a bot message.', ephemeral: true });
    return;
  }

  if (!message.content.trim()) {
    await interaction.reply({ content: '-# Cannot create an event from an empty message.', ephemeral: true });
    return;
  }

  // Check if there's already a pending event for this message
  if (pendingEvents.has(message.id)) {
    await interaction.reply({ content: '-# An event is already being set up for this message.', ephemeral: true });
    return;
  }

  const guildId = interaction.guild.id;
  const config = getGuildConfig(guildId);
  const parsed = parseEventMessage(message.content, config.timezone, message.member?.displayName);

  // Extract first image from attachments or embeds
  const imageUrl =
    message.attachments.find((a) => a.contentType?.startsWith('image/'))?.url ??
    message.embeds.find((e) => e.image)?.image?.url ??
    message.embeds.find((e) => e.thumbnail)?.thumbnail?.url;

  // Store pending event — no detection message since user triggered via context menu
  pendingEvents.set(message.id, {
    parsedDetails: parsed,
    emoji: config.default_emoji,
    timezone: config.timezone,
    locationType: 'address',
    guildId,
    channelId: message.channel.id,
    originalMessage: message,
    imageUrl,
  });

  // Reply with ephemeral preview directly — no public detection message needed
  const payload = buildPreviewPayload(message.id, pendingEvents.get(message.id)!, [
    MessageFlags.Ephemeral,
    MessageFlags.IsComponentsV2,
  ]);

  await interaction.reply(payload);
}

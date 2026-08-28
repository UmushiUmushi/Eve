import {
  ContextMenuCommandBuilder,
  ApplicationCommandType,
  MessageContextMenuCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import { getGuildConfig, getTrackedEventByMessage } from '../database/queries.js';
import { parseEventMessage } from '../parser/event-parser.js';
import { pendingEvents, startDeleteFlow } from '../events/state.js';
import { buildPreviewPayload } from '../events/preview-ui.js';
import { buildDeleteModal } from '../events/delete.js';
import { canManageEvent, extractImageUrl, resolveDisplayName, EPHEMERAL } from '../util/discord.js';
import { contextLogger } from '../util/log.js';

export const createEventContextMenu = new ContextMenuCommandBuilder()
  .setName('Create Event')
  .setType(ApplicationCommandType.Message)
  .setDefaultMemberPermissions(PermissionFlagsBits.CreateEvents);

export const deleteEventContextMenu = new ContextMenuCommandBuilder()
  .setName('Delete Event')
  .setType(ApplicationCommandType.Message)
  .setDefaultMemberPermissions(PermissionFlagsBits.CreateEvents);

export async function handleDeleteEventContextMenu(
  interaction: MessageContextMenuCommandInteraction,
): Promise<void> {
  if (!interaction.guild) {
    await interaction.reply({ content: '-# This command can only be used in a server.', ...EPHEMERAL });
    return;
  }

  const message = interaction.targetMessage;
  const tracked = getTrackedEventByMessage(message.id);

  if (!tracked) {
    await interaction.reply({ content: '-# This message is not a tracked event.', ...EPHEMERAL });
    return;
  }

  if (!canManageEvent(interaction, tracked.created_by)) {
    await interaction.reply({
      content: '-# You don\'t have permission to delete this event. Only the event creator or users with Manage Events permission can do this.',
      ...EPHEMERAL,
    });
    return;
  }

  const guildId = interaction.guild.id;
  const msgUrl = `https://discord.com/channels/${guildId}/${tracked.channel_id}/${tracked.message_id}`;
  const eventUrl = tracked.scheduled_event_id
    ? `https://discord.com/events/${guildId}/${tracked.scheduled_event_id}`
    : null;

  // Thread name doubles as the event title (strip the 🗓️ prefix)
  let eventTitle = 'Event';
  try {
    const thread = await interaction.guild.channels.fetch(tracked.thread_id);
    if (thread?.isThread()) {
      eventTitle = thread.name.replace(/^🗓️\s*/, '');
    }
  } catch (err) {
    contextLogger({ guildId, messageId: message.id })
      .debug({ err, threadId: tracked.thread_id }, 'Thread gone; using default delete title');
  }

  startDeleteFlow(tracked, {
    eventTitle,
    eventContent: message.content || 'No content',
    authorDisplay: await resolveDisplayName(interaction.guild, tracked.created_by),
    messageUrl: msgUrl,
    eventUrl,
  });

  const modal = buildDeleteModal(message.id);
  if (!modal) {
    await interaction.reply({ content: '-# Failed to start delete flow.', ...EPHEMERAL });
    return;
  }

  await interaction.showModal(modal);
}

export async function handleCreateEventContextMenu(
  interaction: MessageContextMenuCommandInteraction,
): Promise<void> {
  if (!interaction.guild) {
    await interaction.reply({ content: '-# This command can only be used in a server.', ...EPHEMERAL });
    return;
  }

  const message = interaction.targetMessage;

  if (message.author.bot) {
    await interaction.reply({ content: '-# Cannot create an event from a bot message.', ...EPHEMERAL });
    return;
  }

  if (!message.content.trim()) {
    await interaction.reply({ content: '-# Cannot create an event from an empty message.', ...EPHEMERAL });
    return;
  }

  if (pendingEvents.has(message.id)) {
    await interaction.reply({ content: '-# An event is already being set up for this message.', ...EPHEMERAL });
    return;
  }

  if (getTrackedEventByMessage(message.id)) {
    await interaction.reply({ content: '-# This message already has an event.', ...EPHEMERAL });
    return;
  }

  const guildId = interaction.guild.id;
  const log = contextLogger({ guildId, messageId: message.id, userId: interaction.user.id });
  const config = getGuildConfig(guildId);

  // Parsing calls the NLP sidecar over the network — defer so the three-second
  // interaction window can't expire while we wait.
  await interaction.deferReply(EPHEMERAL);

  let parsed;
  try {
    parsed = await parseEventMessage(message.content, config.timezone, message.member?.displayName);
  } catch (err) {
    log.error({ err }, 'Event parsing failed for context menu create');
    await interaction.editReply({
      content: '-# Could not read that message — the parsing service is unavailable. Try again shortly.',
    });
    return;
  }

  pendingEvents.set(message.id, {
    parsedDetails: parsed,
    emoji: config.default_emoji,
    timezone: config.timezone,
    locationType: 'address',
    guildId,
    channelId: message.channel.id,
    originalMessage: message,
    imageUrl: extractImageUrl(message),
  });

  const payload = buildPreviewPayload(message.id, pendingEvents.get(message.id)!, [
    MessageFlags.IsComponentsV2,
  ]);

  await interaction.editReply(payload);
}

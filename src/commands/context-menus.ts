import {
  ContextMenuCommandBuilder,
  ApplicationCommandType,
  MessageContextMenuCommandInteraction,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import { getGuildConfig, getTrackedEventByMessage } from '../database/queries.js';
import { parseEventMessage } from '../parser/event-parser.js';
import { pendingEvents } from '../events/state.js';
import { buildPreviewPayload } from '../events/preview.js';
import { startDeleteFlow } from '../events/state.js';
import { buildDeleteModal } from '../events/delete.js';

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
    await interaction.reply({ content: '-# This command can only be used in a server.', ephemeral: true });
    return;
  }

  const message = interaction.targetMessage;
  const tracked = getTrackedEventByMessage(message.id);

  if (!tracked) {
    await interaction.reply({ content: '-# This message is not a tracked event.', ephemeral: true });
    return;
  }

  // Only the event creator or mods can delete
  const isCreator = interaction.user.id === tracked.created_by;
  const isMod = interaction.memberPermissions?.has(PermissionFlagsBits.ManageEvents) ?? false;
  if (!isCreator && !isMod) {
    await interaction.reply({
      content: '-# You don\'t have permission to delete this event. Only the event creator or users with Manage Events permission can do this.',
      ephemeral: true,
    });
    return;
  }

  // Gather event info for the delete modal
  const guildId = interaction.guild.id;
  const msgUrl = `https://discord.com/channels/${guildId}/${tracked.channel_id}/${tracked.message_id}`;

  let eventUrl: string | null = null;
  if (tracked.scheduled_event_id) {
    eventUrl = `https://discord.com/events/${guildId}/${tracked.scheduled_event_id}`;
  }

  // Get thread name for the title (strip 🗓️ prefix)
  let eventTitle = 'Event';
  try {
    const thread = await interaction.guild.channels.fetch(tracked.thread_id);
    if (thread?.isThread()) {
      eventTitle = thread.name.replace(/^🗓️\s*/, '');
    }
  } catch {
    // Thread may be gone
  }

  // Get author display name
  let authorDisplay = 'Unknown user';
  try {
    const member = await interaction.guild.members.fetch(tracked.created_by);
    authorDisplay = member.displayName;
  } catch {
    try {
      const user = await interaction.client.users.fetch(tracked.created_by);
      authorDisplay = user.displayName;
    } catch {
      // Fall back to "Unknown user"
    }
  }

  startDeleteFlow(tracked, {
    eventTitle,
    eventContent: message.content || 'No content',
    authorDisplay,
    messageUrl: msgUrl,
    eventUrl,
  });

  const modal = buildDeleteModal(message.id);
  if (!modal) {
    await interaction.reply({ content: '-# Failed to start delete flow.', ephemeral: true });
    return;
  }

  await interaction.showModal(modal);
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

  // Check if this message already has a tracked event
  if (getTrackedEventByMessage(message.id)) {
    await interaction.reply({ content: '-# This message already has an event.', ephemeral: true });
    return;
  }

  const guildId = interaction.guild.id;
  const config = getGuildConfig(guildId);
  const parsed = await parseEventMessage(message.content, config.timezone, message.member?.displayName);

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

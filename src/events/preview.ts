import {
  ButtonInteraction,
  FileUploadBuilder,
  ModalSubmitInteraction,
  StringSelectMenuInteraction,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  ComponentType,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import type { TextDisplayComponentData, SeparatorComponentData, SectionComponentData, ThumbnailComponentData } from 'discord.js';
import { pendingEvents } from './state.js';
import { cancelCleanup } from './detect.js';
import { removePendingDetection } from '../database/queries.js';
import { createEvent } from './create.js';
import { getTimezoneLabel, TIMEZONES } from '../util/timezones.js';
import { PendingEvent } from '../types.js';
import { handleInteractionError, EventExpiredError } from '../util/errors.js';
import { formatCreateResult } from './create.js';

const sep: SeparatorComponentData = {
  type: ComponentType.Separator,
  divider: true,
  spacing: SeparatorSpacingSize.Small,
};

export function buildPreviewPayload(messageId: string, pending: PendingEvent, flags?: number[]) {
  const details = pending.parsedDetails;
  const conf = details.confidence;

  const header: TextDisplayComponentData = {
    type: ComponentType.TextDisplay,
    content: '**📅 Event Preview**',
  };

  // Build location display
  let locationDisplay: string;
  if (pending.locationType === 'voice') {
    locationDisplay = pending.voiceChannelId ? `<#${pending.voiceChannelId}>` : 'not selected';
  } else {
    locationDisplay = details.location || 'not set';
  }

  // Section 1: Title–Timezone on the left, image thumbnail on the right
  const topLines = [
    `Title: \`${details.title}\`${!conf.title ? ' ⚠️' : ''}`,
    `Date: \`${details.date}\`${!conf.date ? ' ⚠️' : ''}`,
    `Time: \`${formatTimeDisplay(details.time)}\`${!conf.time ? ' ⚠️' : ''}`,
    `Timezone: \`${getTimezoneLabel(pending.timezone)}\``,
  ];

  const topSection: SectionComponentData = {
    type: ComponentType.Section,
    components: [
      { type: ComponentType.TextDisplay, content: topLines.join('\n') } as TextDisplayComponentData,
    ],
    accessory: pending.imageUrl
      ? { type: ComponentType.Thumbnail, media: { url: pending.imageUrl } } as ThumbnailComponentData
      : {
          type: ComponentType.Button,
          style: ButtonStyle.Secondary,
          customId: `eve_picture_${messageId}`,
          label: 'Add Picture',
          emoji: { name: '🖼️' },
        },
  };

  // Section 2: Location + RSVP on the left, change picture button on the right
  const bottomLines = [
    `Location: ${pending.locationType === 'voice' ? locationDisplay : `\`${locationDisplay}\``}${!conf.location && pending.locationType === 'address' ? ' ⚠️' : ''}`,
    `-# Members RSVP by reacting with ${pending.emoji}`,
  ];

  const hasGuessed = (!conf.title || !conf.date || !conf.time || (!conf.location && pending.locationType === 'address'));
  if (hasGuessed) {
    bottomLines.push('', `-# *⚠️ Some fields were guessed — review before confirming*`);
  }

  const bottomContent: TextDisplayComponentData = {
    type: ComponentType.TextDisplay,
    content: bottomLines.join('\n'),
  };

  const bottomSection: SectionComponentData | TextDisplayComponentData = pending.imageUrl
    ? {
        type: ComponentType.Section,
        components: [bottomContent],
        accessory: {
          type: ComponentType.Button,
          style: ButtonStyle.Secondary,
          customId: `eve_picture_${messageId}`,
          label: 'Change Picture',
          emoji: { name: '🖼️' },
        },
      } as SectionComponentData
    : bottomContent;

  const locTypeSelect = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`eve_loctype_${messageId}`)
      .setPlaceholder('Location type')
      .addOptions(
        new StringSelectMenuOptionBuilder()
          .setLabel('📍 Address')
          .setValue('address')
          .setDescription('Free-text address')
          .setDefault(pending.locationType === 'address'),
        new StringSelectMenuOptionBuilder()
          .setLabel('🔊 Voice Channel')
          .setValue('voice')
          .setDescription('Pick a voice or stage channel')
          .setDefault(pending.locationType === 'voice'),
      ),
  );

  return {
    components: [
      header, sep, topSection, bottomSection, sep,
      locTypeSelect,
      buildActionButtons(messageId),
    ],
    flags: flags ?? [MessageFlags.IsComponentsV2],
  };
}

function buildActionButtons(messageId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`eve_confirm_${messageId}`)
      .setLabel('Confirm')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`eve_edit_${messageId}`)
      .setLabel('Edit Details')
      .setEmoji('✏️')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`eve_cancel_${messageId}`)
      .setLabel('Cancel')
      .setEmoji('🚫')
      .setStyle(ButtonStyle.Secondary),
  );
}

export async function handleButton(interaction: ButtonInteraction): Promise<void> {
  const customId = interaction.customId;

  if (customId.startsWith('eve_setup_')) {
    await handleSetup(interaction);
  } else if (customId.startsWith('eve_dismiss_')) {
    await handleDismiss(interaction);
  } else if (customId.startsWith('eve_confirm_')) {
    await handleConfirm(interaction);
  } else if (customId.startsWith('eve_edit_')) {
    await handleEdit(interaction);
  } else if (customId.startsWith('eve_cancel_')) {
    await handleCancel(interaction);
  } else if (customId.startsWith('eve_picture_')) {
    await handlePicture(interaction);
  }
}

export async function handleLocationTypeSelect(interaction: StringSelectMenuInteraction): Promise<void> {
  const messageId = interaction.customId.replace('eve_loctype_', '');
  const pending = pendingEvents.get(messageId);

  if (!pending) {
    await handleInteractionError(interaction, new EventExpiredError());
    return;
  }

  const value = interaction.values[0];
  if (value === 'address' || value === 'voice') {
    pending.locationType = value;
  }

  await interaction.deferUpdate();
  await interaction.editReply(buildPreviewPayload(messageId, pending));
}

export async function handleModal(interaction: ModalSubmitInteraction): Promise<void> {
  if (interaction.customId.startsWith('eve_picmodal_')) {
    await handlePictureModal(interaction);
    return;
  }

  if (!interaction.customId.startsWith('eve_modal_')) return;

  const messageId = interaction.customId.replace('eve_modal_', '');
  const pending = pendingEvents.get(messageId);

  if (!pending) {
    await handleInteractionError(interaction, new EventExpiredError());
    return;
  }

  // Read and validate edited values
  const title = interaction.fields.getTextInputValue('title');
  const date = interaction.fields.getTextInputValue('date');
  const time = interaction.fields.getTextInputValue('time');

  // Validate date format and value
  const dateError = validateDate(date);
  if (dateError) {
    await interaction.reply({ content: `-# ${dateError}`, ephemeral: true });
    return;
  }

  // Validate time format and value
  const timeError = validateTime(time);
  if (timeError) {
    await interaction.reply({ content: `-# ${timeError}`, ephemeral: true });
    return;
  }

  // Update pending event with edited values
  pending.parsedDetails.title = title;
  pending.parsedDetails.date = date;
  pending.parsedDetails.time = time;

  // Timezone
  const tzValues = interaction.fields.getStringSelectValues('timezone');
  if (tzValues?.length) {
    pending.timezone = tzValues[0];
  }

  // Location-specific fields based on type
  if (pending.locationType === 'address') {
    pending.parsedDetails.location = interaction.fields.getTextInputValue('location');
  }

  const selectedChannels = pending.locationType === 'voice'
    ? interaction.fields.getSelectedChannels('voice_channel', false)
    : null;
  if (selectedChannels?.size) {
    pending.voiceChannelId = selectedChannels.first()!.id;
    pending.parsedDetails.confidence.location = true;
  }

  // Mark edited fields as confident
  pending.parsedDetails.confidence.title = true;
  pending.parsedDetails.confidence.date = true;
  pending.parsedDetails.confidence.time = true;
  if (pending.locationType === 'address') {
    pending.parsedDetails.confidence.location = !!pending.parsedDetails.location;
  }

  await interaction.deferUpdate();
  await interaction.editReply(buildPreviewPayload(messageId, pending));
}

async function handleSetup(interaction: ButtonInteraction): Promise<void> {
  const messageId = interaction.customId.replace('eve_setup_', '');
  const pending = pendingEvents.get(messageId);

  if (!pending) {
    await handleInteractionError(interaction, new EventExpiredError());
    return;
  }

  // Permission check: original poster or ManageGuild
  if (!canManageEvent(interaction, pending.originalMessage.author.id)) {
    await interaction.reply({
      content: '-# Only the original poster or server mods can manage this event.',
      ephemeral: true,
    });
    return;
  }

  // Delete the detection message immediately — the ephemeral flow takes over
  if (pending.detectionMessageId) {
    try {
      await interaction.message.delete();
    } catch {
      // Already gone
    }
    cancelCleanup(messageId);
    removePendingDetection(pending.detectionMessageId);
  }

  const payload = buildPreviewPayload(messageId, pending, [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2]);

  await interaction.reply(payload);
}

async function handleDismiss(interaction: ButtonInteraction): Promise<void> {
  const messageId = interaction.customId.replace('eve_dismiss_', '');
  const pending = pendingEvents.get(messageId);

  if (!pending) {
    await handleInteractionError(interaction, new EventExpiredError());
    return;
  }

  if (!canManageEvent(interaction, pending.originalMessage.author.id)) {
    await interaction.reply({
      content: '-# Only the original poster or server mods can manage this event.',
      ephemeral: true,
    });
    return;
  }

  await interaction.deferUpdate();

  // Delete the detection message
  try {
    await interaction.message.delete();
  } catch {
    // Already deleted
  }

  cancelCleanup(messageId);
  if (pending.detectionMessageId) {
    removePendingDetection(pending.detectionMessageId);
  }
  pendingEvents.delete(messageId);
}

async function handleConfirm(interaction: ButtonInteraction): Promise<void> {
  const messageId = interaction.customId.replace('eve_confirm_', '');
  const pending = pendingEvents.get(messageId);

  if (!pending) {
    await interaction.deferUpdate();
    await handleInteractionError(interaction, new EventExpiredError());
    return;
  }

  await interaction.deferUpdate();

  try {
    const result = await createEvent(pending.originalMessage, pending);

    // Update ephemeral message with result (detection message already deleted at setup time)
    const content = formatCreateResult(result.threadUrl, result.warnings);
    await interaction.editReply({
      components: [
        { type: ComponentType.TextDisplay, content } as TextDisplayComponentData,
      ],
      flags: [MessageFlags.IsComponentsV2],
    });

    // Cleanup
    cancelCleanup(messageId);
    if (pending.detectionMessageId) {
      removePendingDetection(pending.detectionMessageId);
    }
    pendingEvents.delete(messageId);
  } catch (err) {
    console.error('Failed to create event:', err);
    cancelCleanup(messageId);
    if (pending.detectionMessageId) {
      removePendingDetection(pending.detectionMessageId);
    }
    pendingEvents.delete(messageId);
    await handleInteractionError(interaction, err);
  }
}

async function handleEdit(interaction: ButtonInteraction): Promise<void> {
  const messageId = interaction.customId.replace('eve_edit_', '');
  const pending = pendingEvents.get(messageId);

  if (!pending) {
    await handleInteractionError(interaction, new EventExpiredError());
    return;
  }

  const details = pending.parsedDetails;

  const modal = new ModalBuilder()
    .setCustomId(`eve_modal_${messageId}`)
    .setTitle('Edit Event Details');

  const locationInput = pending.locationType === 'voice'
    ? new LabelBuilder()
        .setLabel('Voice Channel')
        .setChannelSelectMenuComponent(
          new ChannelSelectMenuBuilder()
            .setCustomId('voice_channel')
            .setChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice),
        )
    : new LabelBuilder()
        .setLabel('Location')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('location')
            .setStyle(TextInputStyle.Short)
            .setValue(details.location)
            .setPlaceholder('123 Main St')
            .setRequired(false),
        );

  modal.addLabelComponents(
    new LabelBuilder()
      .setLabel('Title')
      .setTextInputComponent(
        new TextInputBuilder()
          .setCustomId('title')
          .setStyle(TextInputStyle.Short)
          .setValue(details.title)
          .setMaxLength(100)
          .setRequired(true),
      ),
    new LabelBuilder()
      .setLabel('Date (YYYY-MM-DD)')
      .setTextInputComponent(
        new TextInputBuilder()
          .setCustomId('date')
          .setStyle(TextInputStyle.Short)
          .setValue(details.date)
          .setPlaceholder('2026-03-25')
          .setRequired(true),
      ),
    new LabelBuilder()
      .setLabel('Time (HH:mm or HH:mm-HH:mm, 24h)')
      .setTextInputComponent(
        new TextInputBuilder()
          .setCustomId('time')
          .setStyle(TextInputStyle.Short)
          .setValue(details.time)
          .setPlaceholder('19:00 or 19:00-22:00')
          .setRequired(true),
      ),
    new LabelBuilder()
      .setLabel('Timezone')
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId('timezone')
          .addOptions(
            TIMEZONES.map((tz) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(tz.label)
                .setValue(tz.value)
                .setDefault(tz.value === pending.timezone),
            ),
          ),
      ),
    locationInput
  );

  await interaction.showModal(modal);
}

async function handlePictureModal(interaction: ModalSubmitInteraction): Promise<void> {
  const messageId = interaction.customId.replace('eve_picmodal_', '');
  const pending = pendingEvents.get(messageId);

  if (!pending) {
    await handleInteractionError(interaction, new EventExpiredError());
    return;
  }

  const attachments = interaction.fields.getUploadedFiles('picture', false);
  const firstAttachment = attachments?.first();

  if (firstAttachment?.contentType?.startsWith('image/')) {
    pending.imageUrl = firstAttachment.url;
  }

  await interaction.deferUpdate();
  await interaction.editReply(buildPreviewPayload(messageId, pending));
}

async function handlePicture(interaction: ButtonInteraction): Promise<void> {
  const messageId = interaction.customId.replace('eve_picture_', '');
  const pending = pendingEvents.get(messageId);

  if (!pending) {
    await handleInteractionError(interaction, new EventExpiredError());
    return;
  }

  const modal = new ModalBuilder()
    .setCustomId(`eve_picmodal_${messageId}`)
    .setTitle('Event Picture');

  modal.addLabelComponents(
    new LabelBuilder()
      .setLabel('Upload an image')
      .setFileUploadComponent(
        new FileUploadBuilder()
          .setCustomId('picture')
          .setRequired(true)
          .setMaxValues(1),
      ),
  );

  await interaction.showModal(modal);
}

async function handleCancel(interaction: ButtonInteraction): Promise<void> {
  const messageId = interaction.customId.replace('eve_cancel_', '');
  const pending = pendingEvents.get(messageId);

  if (!pending) {
    await interaction.deferUpdate();
    await handleInteractionError(interaction, new EventExpiredError());
    return;
  }

  // Detection message already deleted at setup time — just clean up remaining state
  if (pending.detectionMessageId) {
    removePendingDetection(pending.detectionMessageId);
  }
  cancelCleanup(messageId);
  pendingEvents.delete(messageId);

  await interaction.deferUpdate();
  await interaction.deleteReply();
}

function formatTimeDisplay(time: string): string {
  if (time.includes('-')) {
    const [start, end] = time.split('-').map((t) => t.trim());
    return `${start} - ${end}`;
  }
  return time;
}

function canManageEvent(interaction: ButtonInteraction, originalAuthorId: string): boolean {
  if (interaction.user.id === originalAuthorId) return true;
  if (interaction.memberPermissions?.has('ManageEvents')) return true;
  return false;
}

function validateDate(date: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return 'Invalid date format — use YYYY-MM-DD (e.g. 2026-03-25).';
  }
  const [year, month, day] = date.split('-').map(Number);
  // Construct a Date and verify the components match (catches overflow like month 13, day 32)
  const d = new Date(year, month - 1, day);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return `Invalid date — ${date} is not a real calendar date.`;
  }
  return null;
}

function validateTime(time: string): string | null {
  const parts = time.includes('-') ? time.split('-').map((t) => t.trim()) : [time.trim()];
  for (const part of parts) {
    if (!/^\d{2}:\d{2}$/.test(part)) {
      return 'Invalid time format — use HH:mm (e.g. 19:00) or HH:mm-HH:mm (e.g. 19:00-22:00).';
    }
    const [h, m] = part.split(':').map(Number);
    if (h > 23 || m > 59) {
      return `Invalid time — ${part} is not a valid time.`;
    }
  }
  return null;
}

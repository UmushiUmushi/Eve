import {
  ButtonInteraction,
  ModalSubmitInteraction,
  StringSelectMenuInteraction,
  ComponentType,
  MessageFlags,
} from 'discord.js';
import type { TextDisplayComponentData } from 'discord.js';
import { pendingEvents } from './state.js';
import { cancelCleanup } from './detect.js';
import { removePendingDetection } from '../database/queries.js';
import { createEvent, formatCreateResult } from './create.js';
import { handleInteractionError, EventExpiredError } from '../util/errors.js';
import { canManageEvent, EPHEMERAL } from '../util/discord.js';
import { contextLogger } from '../util/log.js';
import { validateDate, validateTime, validateEventTiming } from './validators.js';
import { buildPreviewPayload, buildEditModal, buildPictureModal } from './preview-ui.js';

export { buildPreviewPayload } from './preview-ui.js';

/** Drop all in-memory and database state for a pending event. Safe to call twice. */
function clearPending(messageId: string): void {
  const pending = pendingEvents.get(messageId);
  cancelCleanup(messageId);
  if (pending?.detectionMessageId) {
    removePendingDetection(pending.detectionMessageId);
  }
  pendingEvents.delete(messageId);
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

  const dateError = validateDate(date);
  if (dateError) {
    await interaction.reply({ content: `-# ${dateError}`, ...EPHEMERAL });
    return;
  }

  const timeError = validateTime(time);
  if (timeError) {
    await interaction.reply({ content: `-# ${timeError}`, ...EPHEMERAL });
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

  if (!canManageEvent(interaction, pending.originalMessage.author.id)) {
    await interaction.reply({
      content: '-# Only the original poster or server mods can manage this event.',
      ...EPHEMERAL,
    });
    return;
  }

  // Delete the detection message immediately — the ephemeral flow takes over
  if (pending.detectionMessageId) {
    try {
      await interaction.message.delete();
    } catch (err) {
      contextLogger({ guildId: pending.guildId, messageId })
        .debug({ err }, 'Detection message already gone at setup');
    }
    cancelCleanup(messageId);
    removePendingDetection(pending.detectionMessageId);
    pending.detectionMessageId = undefined;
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
      ...EPHEMERAL,
    });
    return;
  }

  await interaction.deferUpdate();

  try {
    await interaction.message.delete();
  } catch (err) {
    contextLogger({ guildId: pending.guildId, messageId })
      .debug({ err }, 'Detection message already gone at dismiss');
  }

  clearPending(messageId);
}

async function handleConfirm(interaction: ButtonInteraction): Promise<void> {
  const messageId = interaction.customId.replace('eve_confirm_', '');
  const pending = pendingEvents.get(messageId);

  if (!pending) {
    await interaction.deferUpdate();
    await handleInteractionError(interaction, new EventExpiredError());
    return;
  }

  const logger = contextLogger({
    guildId: pending.guildId,
    channelId: pending.channelId,
    userId: interaction.user.id,
    messageId,
  });

  // Reject an event in the past before calling Discord, so the user gets a
  // sentence they can act on rather than a raw API rejection.
  const timingError = validateEventTiming(
    pending.parsedDetails.date,
    pending.parsedDetails.time,
    pending.timezone,
  );
  if (timingError) {
    await interaction.reply({ content: `-# ${timingError}`, ...EPHEMERAL });
    return;
  }

  await interaction.deferUpdate();

  try {
    const result = await createEvent(pending.originalMessage, pending);

    logger.info(
      { threadId: result.threadId, scheduledEventId: result.scheduledEventId, warnings: result.warnings.length },
      'Event created',
    );

    const content = formatCreateResult(result.threadUrl, result.warnings);
    await interaction.editReply({
      components: [
        { type: ComponentType.TextDisplay, content } as TextDisplayComponentData,
      ],
      flags: [MessageFlags.IsComponentsV2],
    });

    clearPending(messageId);
  } catch (err) {
    logger.error({ err }, 'Event creation failed');
    clearPending(messageId);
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

  await interaction.showModal(buildEditModal(messageId, pending));
}

async function handlePicture(interaction: ButtonInteraction): Promise<void> {
  const messageId = interaction.customId.replace('eve_picture_', '');
  const pending = pendingEvents.get(messageId);

  if (!pending) {
    await handleInteractionError(interaction, new EventExpiredError());
    return;
  }

  await interaction.showModal(buildPictureModal(messageId));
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

async function handleCancel(interaction: ButtonInteraction): Promise<void> {
  const messageId = interaction.customId.replace('eve_cancel_', '');
  const pending = pendingEvents.get(messageId);

  if (!pending) {
    await interaction.deferUpdate();
    await handleInteractionError(interaction, new EventExpiredError());
    return;
  }

  clearPending(messageId);

  await interaction.deferUpdate();
  await interaction.deleteReply();
}

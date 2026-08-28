import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ModalSubmitInteraction,
  GuildScheduledEvent,
  PartialGuildScheduledEvent,
  AnyThreadChannel,
  ModalBuilder,
  LabelBuilder,
  CheckboxBuilder,
  TextDisplayBuilder,
} from 'discord.js';
import {
  removeTrackedEvent,
  removePendingDetection,
  getTrackedEventByScheduledEvent,
  getTrackedEventByThread,
  clearScheduledEventId,
} from '../database/queries.js';
import { pendingDeletions } from './state.js';
import { cancelCleanup } from './detect.js';
import { DeleteFlowExpiredError, CleanupPromptExpiredError, handleInteractionError } from '../util/errors.js';
import { canManageEvent, EPHEMERAL } from '../util/discord.js';
import { contextLogger } from '../util/log.js';

// ==============================
// Builders
// ==============================

/** Buttons on the public "a tracked event message was deleted" prompt. */
export function buildCleanupButtons(messageId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`eve_delcleanup_${messageId}`)
      .setLabel('Clean Up')
      .setEmoji('🧹')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`eve_deldismiss_${messageId}`)
      .setLabel('Dismiss')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Secondary),
  );
}

export function buildDeleteModal(messageId: string): ModalBuilder | null {
  const pending = pendingDeletions.get(messageId);
  if (!pending) return null;

  const { info, tracked } = pending;

  const modal = new ModalBuilder()
    .setCustomId(`eve_delmodal_${messageId}`)
    .setTitle('Delete Event?');

  // Event info (author, links) as display text
  const messageLink = info.messageUrl
    ? `[Go to Original Message](${info.messageUrl})`
    : 'Original message deleted';
  const eventLink = info.eventUrl
    ? `[Go to Scheduled Event](${info.eventUrl})`
    : 'No scheduled event found';

  modal.addTextDisplayComponents(
    new TextDisplayBuilder()
      .setContent(`**${truncate(info.authorDisplay, 45)}**\n${truncate(info.eventContent, 400)}\n\n${messageLink}\n${eventLink}`),
  );

  // Thread deletion is opt-in
  modal.addLabelComponents(
    new LabelBuilder()
      .setLabel('Also delete the event thread?')
      .setCheckboxComponent(
        new CheckboxBuilder()
          .setCustomId('delete_thread')
          .setDefault(false),
      ),
  );

  const willDelete = [
    tracked.scheduled_event_id ? 'scheduled event' : null,
    'original message',
    'rsvp tracking',
  ].filter(Boolean).join(' + ');

  modal.addLabelComponents(
    new LabelBuilder()
      .setLabel('⚠️ Confirm Permanent Deletion')
      .setDescription(truncate(`Check this box to confirm. Will permanently delete: ${willDelete}. Thread optional.`, 100))
      .setCheckboxComponent(
        new CheckboxBuilder()
          .setCustomId('confirm_delete')
          .setDefault(false),
      ),
  );

  return modal;
}

// ==============================
// Modal submit handler
// ==============================

export async function handleDeleteModal(interaction: ModalSubmitInteraction): Promise<void> {
  if (!interaction.customId.startsWith('eve_delmodal_')) return;

  const messageId = interaction.customId.replace('eve_delmodal_', '');

  try {
    const pending = pendingDeletions.get(messageId);
    if (!pending) throw new DeleteFlowExpiredError();
    if (!interaction.guild) throw new DeleteFlowExpiredError();

    const confirmed = interaction.fields.getCheckbox('confirm_delete');
    if (!confirmed) {
      await interaction.reply({ content: '-# You must check the confirmation box to proceed.', ...EPHEMERAL });
      return;
    }

    await interaction.deferReply(EPHEMERAL);

    const deleteThread = interaction.fields.getCheckbox('delete_thread');
    const tracked = pending.tracked;
    const guild = interaction.guild;
    const results: string[] = [];
    const log = contextLogger({
      guildId: tracked.guild_id,
      channelId: tracked.channel_id,
      messageId: tracked.message_id,
      userId: interaction.user.id,
    });

    // Delete scheduled event
    if (tracked.scheduled_event_id) {
      try {
        const scheduledEvent = await guild.scheduledEvents.fetch(tracked.scheduled_event_id);
        await scheduledEvent.delete();
        results.push('Scheduled event deleted');
      } catch (err) {
        log.warn({ err, scheduledEventId: tracked.scheduled_event_id }, 'Could not delete scheduled event');
        results.push(`⚠️ Scheduled event — ${err instanceof Error ? err.message : 'already deleted or inaccessible'}`);
      }
    }

    // Delete thread (optional)
    if (deleteThread) {
      try {
        const thread = await guild.channels.fetch(tracked.thread_id);
        if (thread?.isThread()) {
          await thread.delete();
          results.push('Thread deleted');
        }
      } catch (err) {
        log.warn({ err, threadId: tracked.thread_id }, 'Could not delete thread');
        results.push(`⚠️ Thread — ${err instanceof Error ? err.message : 'already deleted or inaccessible'}`);
      }
    } else {
      results.push('Thread kept');
    }

    // Delete the original message
    try {
      const channel = await guild.channels.fetch(tracked.channel_id);
      if (channel?.isTextBased() && 'messages' in channel) {
        const originalMsg = await channel.messages.fetch(tracked.message_id);
        await originalMsg.delete();
        results.push('Original message deleted');
      }
    } catch (err) {
      const isUnknown = err instanceof Error && (err.message === 'Unknown Message' || (err as { code?: number }).code === 10008);
      if (!isUnknown) log.warn({ err }, 'Could not delete original message');
      results.push(`⚠️ Original message — ${isUnknown ? 'already deleted' : err instanceof Error ? err.message : 'inaccessible'}`);
    }

    // Remove from DB
    removeTrackedEvent(tracked.message_id);
    results.push('Tracking removed');

    // Clean up detection message state (message itself already deleted when flow started)
    if (pending.detectionMessageId) {
      cancelCleanup(messageId);
      removePendingDetection(pending.detectionMessageId);
    }

    pendingDeletions.delete(messageId);
    log.info({ deleteThread }, 'Event deleted');

    await interaction.editReply({ content: formatDeleteResult(results) });
  } catch (error) {
    await handleInteractionError(interaction, error);
  }
}

// ==============================
// Button handlers (public cleanup prompt)
// ==============================

export async function handleDeleteButton(interaction: ButtonInteraction): Promise<void> {
  const customId = interaction.customId;

  if (customId.startsWith('eve_delcleanup_')) {
    await handleCleanupButton(interaction);
  } else if (customId.startsWith('eve_deldismiss_')) {
    await handleDismissButton(interaction);
  }
}

async function handleCleanupButton(interaction: ButtonInteraction): Promise<void> {
  const messageId = interaction.customId.replace('eve_delcleanup_', '');

  try {
    const pending = pendingDeletions.get(messageId);
    if (!pending) throw new CleanupPromptExpiredError();

    if (!canManageEvent(interaction, pending.tracked.created_by)) {
      await interaction.reply({
        content: '-# Only the event creator or server mods can clean up events.',
        ...EPHEMERAL,
      });
      return;
    }

    // Delete the cleanup prompt immediately — the modal takes over
    if (pending.detectionMessageId) {
      try {
        await interaction.message.delete();
      } catch (err) {
        contextLogger({ messageId }).debug({ err }, 'Cleanup prompt already gone');
      }
    }

    const modal = buildDeleteModal(messageId);
    if (!modal) throw new CleanupPromptExpiredError();

    await interaction.showModal(modal);
  } catch (error) {
    await handleInteractionError(interaction, error);
  }
}

async function handleDismissButton(interaction: ButtonInteraction): Promise<void> {
  const messageId = interaction.customId.replace('eve_deldismiss_', '');

  try {
    const pending = pendingDeletions.get(messageId);
    if (!pending) throw new CleanupPromptExpiredError();

    if (!canManageEvent(interaction, pending.tracked.created_by)) {
      await interaction.reply({
        content: '-# Only the event creator or server mods can dismiss this.',
        ...EPHEMERAL,
      });
      return;
    }

    await interaction.deferUpdate();

    if (pending.detectionMessageId) {
      try {
        await interaction.message.delete();
      } catch (err) {
        contextLogger({ messageId }).debug({ err }, 'Cleanup prompt already gone at dismiss');
      }
      cancelCleanup(messageId);
      removePendingDetection(pending.detectionMessageId);
    }

    pendingDeletions.delete(messageId);
  } catch (error) {
    await handleInteractionError(interaction, error);
  }
}

// ==============================
// Scheduled event deletion (orphan cleanup)
// ==============================

/**
 * When a scheduled event is deleted, clear its ID from the tracked event.
 * If the message is also gone, remove the row entirely.
 */
export async function handleScheduledEventDelete(
  event: GuildScheduledEvent | PartialGuildScheduledEvent,
): Promise<void> {
  const tracked = getTrackedEventByScheduledEvent(event.id);
  if (!tracked) return;

  const log = contextLogger({ guildId: tracked.guild_id, messageId: tracked.message_id });

  try {
    const guild = event.guild ?? event.client.guilds.cache.get(tracked.guild_id);
    if (guild) {
      const channel = await guild.channels.fetch(tracked.channel_id);
      if (channel?.isTextBased() && 'messages' in channel) {
        await channel.messages.fetch(tracked.message_id);
        clearScheduledEventId(tracked.message_id);
        log.info('Scheduled event deleted externally; cleared reference');
        return;
      }
    }
  } catch (err) {
    log.debug({ err }, 'Original message also gone');
  }

  removeTrackedEvent(tracked.message_id);
  log.info('Scheduled event and message both gone; removed tracking');
}

// ==============================
// Thread deletion (orphan cleanup)
// ==============================

/** When a tracked event's thread is deleted, remove the row entirely. */
export async function handleThreadDelete(thread: AnyThreadChannel): Promise<void> {
  const tracked = getTrackedEventByThread(thread.id);
  if (!tracked) return;
  removeTrackedEvent(tracked.message_id);
  contextLogger({ guildId: tracked.guild_id, messageId: tracked.message_id })
    .info({ threadId: thread.id }, 'Thread deleted externally; removed tracking');
}

// ==============================
// Utility
// ==============================

export function formatDeleteResult(results: string[]): string {
  const lines = results.map((r) => `-# • ${r}`).join('\n');
  return `-# ✅ Event cleaned up:\n${lines}`;
}

function truncate(str: string, max: number): string {
  if (str.length <= max) return str;
  return str.slice(0, max - 1) + '…';
}

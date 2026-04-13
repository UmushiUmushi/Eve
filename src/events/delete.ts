import {
  ButtonInteraction,
  ModalSubmitInteraction,
  GuildScheduledEvent,
  PartialGuildScheduledEvent,
  AnyThreadChannel,
  ModalBuilder,
  LabelBuilder,
  CheckboxBuilder,
  TextDisplayBuilder,
  PermissionFlagsBits,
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

// ==============================
// Delete modal builder
// ==============================

export function buildDeleteModal(messageId: string): ModalBuilder | null {
  const pending = pendingDeletions.get(messageId);
  if (!pending) return null;

  const { info, tracked } = pending;

  const modal = new ModalBuilder()
    .setCustomId(`eve_delmodal_${messageId}`)
    .setTitle('Delete Event?');

  // Row 1: Event info (author, links)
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

  // Row 4: Thread deletion checkbox
  modal.addLabelComponents(
    new LabelBuilder()
      .setLabel('Also delete the event thread?')
      .setCheckboxComponent(
        new CheckboxBuilder()
          .setCustomId('delete_thread')
          .setDefault(false),
      ),
  );

  // Row 5: Confirmation
  const willDelete = [
    tracked.scheduled_event_id ? 'scheduled event' : null,
    'original message',
    'rsvp tracking',
  ].filter(Boolean).join(' + ');

  modal.addLabelComponents(
    new LabelBuilder()
      .setLabel('\u26a0\ufe0f Confirm Permanent Deletion')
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

    const confirmed = interaction.fields.getCheckbox('confirm_delete');
    if (!confirmed) {
      await interaction.reply({ content: '-# You must check the confirmation box to proceed.', ephemeral: true });
      return;
    }

    await interaction.deferReply({ ephemeral: true });

    const deleteThread = interaction.fields.getCheckbox('delete_thread');
    const tracked = pending.tracked;
    const results: string[] = [];

    // Delete scheduled event
    if (tracked.scheduled_event_id) {
      try {
        const scheduledEvent = await interaction.guild!.scheduledEvents.fetch(tracked.scheduled_event_id);
        await scheduledEvent.delete();
        results.push('Scheduled event deleted');
      } catch (err) {
        results.push(`\u26a0\ufe0f Scheduled event \u2014 ${err instanceof Error ? err.message : 'already deleted or inaccessible'}`);
      }
    }

    // Delete thread (optional)
    if (deleteThread) {
      try {
        const thread = await interaction.guild!.channels.fetch(tracked.thread_id);
        if (thread?.isThread()) {
          await thread.delete();
          results.push('Thread deleted');
        }
      } catch (err) {
        results.push(`\u26a0\ufe0f Thread \u2014 ${err instanceof Error ? err.message : 'already deleted or inaccessible'}`);
      }
    } else {
      results.push('Thread kept');
    }

    // Delete the original message
    try {
      const channel = await interaction.guild!.channels.fetch(tracked.channel_id);
      if (channel?.isTextBased() && 'messages' in channel) {
        const originalMsg = await channel.messages.fetch(tracked.message_id);
        await originalMsg.delete();
        results.push('Original message deleted');
      }
    } catch (err) {
      const isUnknown = err instanceof Error && (err.message === 'Unknown Message' || (err as any).code === 10008);
      results.push(`\u26a0\ufe0f Original message \u2014 ${isUnknown ? 'already deleted' : err instanceof Error ? err.message : 'inaccessible'}`);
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

    const isCreator = interaction.user.id === pending.tracked.created_by;
    const isMod = interaction.memberPermissions?.has(PermissionFlagsBits.ManageEvents) ?? false;
    if (!isCreator && !isMod) {
      await interaction.reply({
        content: '-# Only the event creator or server mods can clean up events.',
        ephemeral: true,
      });
      return;
    }

    // Delete the cleanup prompt immediately — the modal takes over
    if (pending.detectionMessageId) {
      try {
        await interaction.message.delete();
      } catch {
        // Already gone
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

    const isCreator = interaction.user.id === pending.tracked.created_by;
    const isMod = interaction.memberPermissions?.has(PermissionFlagsBits.ManageEvents) ?? false;
    if (!isCreator && !isMod) {
      await interaction.reply({
        content: '-# Only the event creator or server mods can dismiss this.',
        ephemeral: true,
      });
      return;
    }

    await interaction.deferUpdate();

    if (pending.detectionMessageId) {
      try {
        await interaction.message.delete();
      } catch {
        // Already gone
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

  try {
    const guild = event.guild ?? event.client.guilds.cache.get(tracked.guild_id);
    if (guild) {
      const channel = await guild.channels.fetch(tracked.channel_id);
      if (channel?.isTextBased() && 'messages' in channel) {
        await channel.messages.fetch(tracked.message_id);
        clearScheduledEventId(tracked.message_id);
        return;
      }
    }
  } catch {
    // Message is gone too
  }

  removeTrackedEvent(tracked.message_id);
}

// ==============================
// Thread deletion (orphan cleanup)
// ==============================

/**
 * When a tracked event's thread is deleted, remove the row entirely.
 */
export async function handleThreadDelete(thread: AnyThreadChannel): Promise<void> {
  const tracked = getTrackedEventByThread(thread.id);
  if (!tracked) return;
  removeTrackedEvent(tracked.message_id);
}

// ==============================
// Utility
// ==============================

function formatDeleteResult(results: string[]): string {
  const lines = results.map((r) => `-# • ${r}`).join('\n');
  return `-# ✅ Event cleaned up:\n${lines}`;
}

function truncate(str: string, max: number): string {
  if (str.length <= max) return str;
  return str.slice(0, max - 1) + '\u2026';
}

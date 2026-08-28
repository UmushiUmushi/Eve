import {
  ButtonInteraction,
  ModalSubmitInteraction,
  MessageContextMenuCommandInteraction,
  StringSelectMenuInteraction,
  ComponentType,
  MessageFlags,
} from 'discord.js';
import type { TextDisplayComponentData } from 'discord.js';
import { contextLogger, correlationId } from './log.js';
import { EPHEMERAL } from './discord.js';

// ==============================
// Error classes
// ==============================

export class EveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EveError';
  }
}

/**
 * Join a message with an optional detail, ending in exactly one full stop.
 * Discord's own error strings usually end in a period already.
 */
function withDetail(message: string, detail?: string): string {
  if (!detail) return `${message}.`;
  return `${message} — ${detail.trim().replace(/\.+$/, '')}.`;
}

export class EventExpiredError extends EveError {
  constructor() {
    super('This event setup has expired.');
    this.name = 'EventExpiredError';
  }
}

export class AlreadyTrackedError extends EveError {
  constructor() {
    super('This message already has an event.');
    this.name = 'AlreadyTrackedError';
  }
}

export class ThreadExistsError extends EveError {
  constructor(detail?: string) {
    super(withDetail('This message already has a thread', detail));
    this.name = 'ThreadExistsError';
  }
}

export class ThreadCreationError extends EveError {
  constructor(detail?: string) {
    super(withDetail('Failed to create event thread', detail));
    this.name = 'ThreadCreationError';
  }
}

export class EventCreationError extends EveError {
  constructor(detail?: string) {
    super(withDetail('Failed to create scheduled event', detail));
    this.name = 'EventCreationError';
  }
}

export class DeleteFlowExpiredError extends EveError {
  constructor() {
    super('This delete flow has expired.');
    this.name = 'DeleteFlowExpiredError';
  }
}

export class CleanupPromptExpiredError extends EveError {
  constructor() {
    super('This cleanup prompt has expired.');
    this.name = 'CleanupPromptExpiredError';
  }
}

// ==============================
// Interaction error handler
// ==============================

type Interaction =
  | ButtonInteraction
  | ModalSubmitInteraction
  | MessageContextMenuCommandInteraction
  | StringSelectMenuInteraction;

/**
 * Send a user-facing error message for a known or unknown error.
 * Handles both deferred and non-deferred interactions.
 */
export async function handleInteractionError(interaction: Interaction, error: unknown): Promise<void> {
  const message = formatErrorMessage(interaction, error);

  try {
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply({
        components: [
          { type: ComponentType.TextDisplay, content: message } as TextDisplayComponentData,
        ],
        flags: [MessageFlags.IsComponentsV2],
      });
    } else {
      await interaction.reply({ content: message, ...EPHEMERAL });
    }
  } catch (err) {
    // The interaction token may have expired, or the reply may have been
    // deleted. Nothing further we can show the user — but this must be visible.
    contextLogger({
      guildId: interaction.guildId,
      userId: interaction.user.id,
    }).error({ err, original: error }, 'Could not deliver error message to user');
  }
}

/**
 * Extract the human-readable message from a Discord API error.
 * Discord errors look like: "Invalid Form Body\nfield[ERROR_CODE]: Human readable message."
 * This extracts just "Human readable message." from the last line.
 */
export function extractDiscordErrorDetail(message: string): string {
  const lines = message.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const match = lines[i].match(/\]: (.+)/);
    if (match) return match[1];
  }
  return message;
}

/**
 * Typed EveErrors carry text written for users, so they are shown verbatim.
 *
 * Anything else is an internal failure whose message may name a filesystem
 * path, an internal hostname, or a SQLite detail — none of which belongs in a
 * Discord channel. Those are logged against a short id that the user can quote
 * in a bug report.
 */
function formatErrorMessage(interaction: Interaction, error: unknown): string {
  if (error instanceof EveError) {
    return `-# ${error.message}`;
  }

  const id = correlationId();
  contextLogger({
    guildId: interaction.guildId,
    channelId: interaction.channelId,
    userId: interaction.user.id,
  }).error({ err: error, correlationId: id }, 'Unhandled interaction error');

  return `-# Something went wrong. If you report this, quote reference \`${id}\`.`;
}

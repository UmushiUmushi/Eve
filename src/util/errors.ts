import {
  ButtonInteraction,
  ModalSubmitInteraction,
  MessageContextMenuCommandInteraction,
  StringSelectMenuInteraction,
  ComponentType,
  MessageFlags,
} from 'discord.js';
import type { TextDisplayComponentData } from 'discord.js';

// ==============================
// Error classes
// ==============================

export class EveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EveError';
  }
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
    super(`This message already has a thread${detail ? ` — ${detail}` : ''}.`);
    this.name = 'ThreadExistsError';
  }
}

export class ThreadCreationError extends EveError {
  constructor(detail?: string) {
    super(`Failed to create event thread${detail ? ` — ${detail}` : ''}.`);
    this.name = 'ThreadCreationError';
  }
}

export class EventCreationError extends EveError {
  constructor(detail?: string) {
    super(`Failed to create scheduled event${detail ? ` — ${detail}` : ''}.`);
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

type Interaction = ButtonInteraction | ModalSubmitInteraction | MessageContextMenuCommandInteraction | StringSelectMenuInteraction;

/**
 * Send a user-facing error message for a known or unknown error.
 * Handles both deferred and non-deferred interactions.
 */
export async function handleInteractionError(interaction: Interaction, error: unknown): Promise<void> {
  const message = formatErrorMessage(error);

  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({
      components: [
        { type: ComponentType.TextDisplay, content: message } as TextDisplayComponentData,
      ],
      flags: [MessageFlags.IsComponentsV2],
    });
  } else {
    await interaction.reply({ content: message, ephemeral: true });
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

function formatErrorMessage(error: unknown): string {
  if (error instanceof EveError) {
    return `-# ${error.message}`;
  }

  console.error('Unexpected error:', error);

  const detail = error instanceof Error ? error.message : String(error);
  return `-# Something went wrong — ${detail}`;
}


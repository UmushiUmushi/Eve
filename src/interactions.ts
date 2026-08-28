import { Events, type Interaction } from 'discord.js';
import { handleEveCommand } from './commands/general.js';
import {
  handleCreateEventContextMenu,
  handleDeleteEventContextMenu,
} from './commands/context-menus.js';
import {
  handleSetupChannelSelect,
  handleSetupRoleSelect,
  handleSetupTimezoneSelect,
  handleSetupConfirm,
} from './commands/setup.js';
import { handleButton, handleModal, handleLocationTypeSelect } from './events/preview.js';
import { handleDeleteButton, handleDeleteModal } from './events/delete.js';
import { handleInteractionError } from './util/errors.js';
import { contextLogger } from './util/log.js';

/**
 * Custom-id routing.
 *
 * Routing used to be prefix if/else chains spread across index.ts, preview.ts
 * and delete.ts, so the dispatch order for any given id was not visible in one
 * place. Order matters here: exact ids are listed before prefixes that would
 * also match them — `eve_setup_confirm` is a setup-wizard button and must not
 * fall through to the `eve_setup_` event-detection handler.
 */

type Handler<T> = (interaction: T) => Promise<void>;

interface Route<T> {
  /** Exact custom id, or a prefix when `prefix` is true. */
  id: string;
  prefix?: boolean;
  handle: Handler<T>;
}

export function match<T>(routes: Route<T>[], customId: string): Handler<T> | undefined {
  for (const route of routes) {
    if (route.prefix ? customId.startsWith(route.id) : customId === route.id) {
      return route.handle;
    }
  }
  return undefined;
}

export const buttonRoutes: Route<never>[] = [
  // Exact ids first — see note above.
  { id: 'eve_setup_confirm', handle: handleSetupConfirm as Handler<never> },

  { id: 'eve_delcleanup_', prefix: true, handle: handleDeleteButton as Handler<never> },
  { id: 'eve_deldismiss_', prefix: true, handle: handleDeleteButton as Handler<never> },

  { id: 'eve_setup_', prefix: true, handle: handleButton as Handler<never> },
  { id: 'eve_dismiss_', prefix: true, handle: handleButton as Handler<never> },
  { id: 'eve_confirm_', prefix: true, handle: handleButton as Handler<never> },
  { id: 'eve_edit_', prefix: true, handle: handleButton as Handler<never> },
  { id: 'eve_cancel_', prefix: true, handle: handleButton as Handler<never> },
  { id: 'eve_picture_', prefix: true, handle: handleButton as Handler<never> },
];

export const modalRoutes: Route<never>[] = [
  { id: 'eve_delmodal_', prefix: true, handle: handleDeleteModal as Handler<never> },
  { id: 'eve_modal_', prefix: true, handle: handleModal as Handler<never> },
  { id: 'eve_picmodal_', prefix: true, handle: handleModal as Handler<never> },
];

export const stringSelectRoutes: Route<never>[] = [
  { id: 'eve_setup_timezone', handle: handleSetupTimezoneSelect as Handler<never> },
  { id: 'eve_loctype_', prefix: true, handle: handleLocationTypeSelect as Handler<never> },
];

const channelSelectRoutes: Route<never>[] = [
  { id: 'eve_setup_channels', handle: handleSetupChannelSelect as Handler<never> },
];

const roleSelectRoutes: Route<never>[] = [
  { id: 'eve_setup_role', handle: handleSetupRoleSelect as Handler<never> },
];

const commandRoutes: Record<string, Handler<never>> = {
  eve: handleEveCommand as Handler<never>,
  'Create Event': handleCreateEventContextMenu as Handler<never>,
  'Delete Event': handleDeleteEventContextMenu as Handler<never>,
};

function resolve(interaction: Interaction): Handler<never> | undefined {
  if (interaction.isChatInputCommand() || interaction.isMessageContextMenuCommand()) {
    return commandRoutes[interaction.commandName];
  }
  if (interaction.isButton()) return match(buttonRoutes, interaction.customId);
  if (interaction.isModalSubmit()) return match(modalRoutes, interaction.customId);
  if (interaction.isStringSelectMenu()) return match(stringSelectRoutes, interaction.customId);
  if (interaction.isChannelSelectMenu()) return match(channelSelectRoutes, interaction.customId);
  if (interaction.isRoleSelectMenu()) return match(roleSelectRoutes, interaction.customId);
  return undefined;
}

export async function routeInteraction(interaction: Interaction): Promise<void> {
  const handler = resolve(interaction);
  if (!handler) return;

  try {
    await (handler as Handler<Interaction>)(interaction);
  } catch (err) {
    // A handler threw past its own error handling. Log it, then make a
    // best-effort attempt to tell the user rather than leaving the interaction
    // spinning until Discord times it out.
    contextLogger({
      guildId: interaction.guildId,
      channelId: interaction.channelId,
      userId: interaction.user.id,
    }).error({ err }, 'Interaction handler threw');

    if (
      interaction.isButton() ||
      interaction.isModalSubmit() ||
      interaction.isStringSelectMenu() ||
      interaction.isMessageContextMenuCommand()
    ) {
      await handleInteractionError(interaction, err);
    }
  }
}

export const InteractionCreate = Events.InteractionCreate;

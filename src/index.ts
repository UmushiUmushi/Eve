import 'dotenv/config';
import {
  Client,
  GatewayIntentBits,
  Partials,
  REST,
  Routes,
  Events,
} from 'discord.js';
import { eveCommand, handleEveCommand } from './commands/general.js';
import { createEventContextMenu, handleCreateEventContextMenu, deleteEventContextMenu, handleDeleteEventContextMenu } from './commands/context-menus.js';
import {
  handleSetupChannelSelect,
  handleSetupRoleSelect,
  handleSetupTimezoneSelect,
  handleSetupConfirm,
} from './commands/setup.js';
import { handleMessage, handleMessageDelete } from './events/detect.js';
import { handleButton, handleModal, handleLocationTypeSelect } from './events/preview.js';
import { handleReactionAdd, handleScheduledEventUserAdd } from './events/rsvp.js';
import { handleDeleteButton, handleDeleteModal, handleScheduledEventDelete, handleThreadDelete } from './events/delete.js';
import { startPruning, stopPruning } from './util/pruning.js';
import { getAllPendingDetections, removePendingDetection } from './database/queries.js';
import { closeDatabase } from './database/connection.js';

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
const devGuildId = process.env.DISCORD_DEV_GUILD_ID;

if (!token || !clientId) {
  console.error('Missing DISCORD_TOKEN or DISCORD_CLIENT_ID in environment variables.');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildScheduledEvents,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction],
});

// Register slash commands on startup
async function registerCommands(): Promise<void> {
  const rest = new REST({ version: '10' }).setToken(token!);
  try {
    const commands = [eveCommand.toJSON(), createEventContextMenu.toJSON(), deleteEventContextMenu.toJSON()];
    if (devGuildId) {
      console.log(`Registering slash commands to dev guild ${devGuildId}...`);
      await rest.put(Routes.applicationGuildCommands(clientId!, devGuildId), { body: commands });
    } else {
      console.log('Registering slash commands globally...');
      await rest.put(Routes.applicationCommands(clientId!), { body: commands });
    }
    console.log('Slash commands registered.');
  } catch (err) {
    console.error('Failed to register slash commands:', err);
  }
}

// Clean up all pending detection messages from before a restart.
// In-memory pending event state doesn't survive restarts, so these
// buttons would be non-functional — delete them to avoid confusion.
async function cleanupPendingDetections(): Promise<void> {
  const pending = getAllPendingDetections();
  for (const detection of pending) {
    try {
      const channel = await client.channels.fetch(detection.channel_id);
      if (channel?.isTextBased() && 'messages' in channel) {
        const msg = await channel.messages.fetch(detection.detection_message_id);
        await msg.delete();
      }
    } catch {
      // Message already deleted or channel inaccessible
    }
    removePendingDetection(detection.detection_message_id);
  }
  if (pending.length > 0) {
    console.log(`Cleaned up ${pending.length} pending detection message(s) from previous session.`);
  }
}

client.once(Events.ClientReady, async (readyClient) => {
  console.log(`Logged in as ${readyClient.user.tag}`);
  await registerCommands();
  await cleanupPendingDetections();
  startPruning();
});

// Slash command handler
client.on(Events.InteractionCreate, async (interaction) => {
  if (interaction.isChatInputCommand() && interaction.commandName === 'eve') {
    await handleEveCommand(interaction);
  } else if (interaction.isMessageContextMenuCommand() && interaction.commandName === 'Create Event') {
    await handleCreateEventContextMenu(interaction);
  } else if (interaction.isMessageContextMenuCommand() && interaction.commandName === 'Delete Event') {
    await handleDeleteEventContextMenu(interaction);
  } else if (interaction.isButton()) {
    if (interaction.customId === 'eve_setup_confirm') {
      await handleSetupConfirm(interaction);
    } else if (interaction.customId.startsWith('eve_del')) {
      await handleDeleteButton(interaction);
    } else {
      await handleButton(interaction);
    }
  } else if (interaction.isModalSubmit()) {
    if (interaction.customId.startsWith('eve_delmodal_')) {
      await handleDeleteModal(interaction);
    } else {
      await handleModal(interaction);
    }
  } else if (interaction.isChannelSelectMenu() && interaction.customId === 'eve_setup_channels') {
    await handleSetupChannelSelect(interaction);
  } else if (interaction.isRoleSelectMenu() && interaction.customId === 'eve_setup_role') {
    await handleSetupRoleSelect(interaction);
  } else if (interaction.isStringSelectMenu()) {
    if (interaction.customId === 'eve_setup_timezone') {
      await handleSetupTimezoneSelect(interaction);
    } else if (interaction.customId.startsWith('eve_loctype_')) {
      await handleLocationTypeSelect(interaction);
    }
  }
});

// Message handler (event detection)
client.on(Events.MessageCreate, handleMessage);

// Reaction handler (RSVP tracking)
client.on(Events.MessageReactionAdd, handleReactionAdd);

// Scheduled event interest tracking (RSVP via "Interested")
client.on(Events.GuildScheduledEventUserAdd, handleScheduledEventUserAdd);

// Cleanup handlers (orphan detection)
client.on(Events.MessageDelete, handleMessageDelete);
client.on(Events.GuildScheduledEventDelete, handleScheduledEventDelete);
client.on(Events.ThreadDelete, handleThreadDelete);

// Graceful shutdown
function shutdown(signal: string): void {
  console.log(`Received ${signal}, shutting down...`);
  stopPruning();
  client.destroy();
  closeDatabase();
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

client.login(token);

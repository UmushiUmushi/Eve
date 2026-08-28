import 'dotenv/config';
import { Client, GatewayIntentBits, Partials, REST, Routes, Events } from 'discord.js';
import { eveCommand } from './commands/general.js';
import { createEventContextMenu, deleteEventContextMenu } from './commands/context-menus.js';
import { routeInteraction } from './interactions.js';
import { handleMessage, handleMessageDelete } from './events/detect.js';
import { handleReactionAdd, handleScheduledEventUserAdd } from './events/rsvp.js';
import { handleScheduledEventDelete, handleThreadDelete } from './events/delete.js';
import { startPruning, stopPruning } from './util/pruning.js';
import { getAllPendingDetections, removePendingDetection } from './database/queries.js';
import { initDatabase, closeDatabase } from './database/connection.js';
import { checkNlpService } from './parser/nlp-client.js';
import { startHeartbeat, stopHeartbeat } from './util/health.js';
import { log } from './util/log.js';

const token = process.env.DISCORD_TOKEN;
const clientId = process.env.DISCORD_CLIENT_ID;
const devGuildId = process.env.DISCORD_DEV_GUILD_ID;

if (!token || !clientId) {
  log.fatal('Missing DISCORD_TOKEN or DISCORD_CLIENT_ID in environment variables.');
  process.exit(1);
}

// Open the database and run migrations before touching Discord. Doing this
// lazily meant a migration failure surfaced as an unhandled rejection inside
// the ClientReady handler — the bot appeared online with every database-backed
// action failing. Fail here instead, loudly, before anyone can interact.
try {
  initDatabase();
} catch (err) {
  log.fatal({ err }, 'Database initialization failed — refusing to start');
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

async function registerCommands(): Promise<void> {
  const rest = new REST({ version: '10' }).setToken(token!);
  try {
    const commands = [
      eveCommand.toJSON(),
      createEventContextMenu.toJSON(),
      deleteEventContextMenu.toJSON(),
    ];
    if (devGuildId) {
      await rest.put(Routes.applicationGuildCommands(clientId!, devGuildId), { body: commands });
      log.info({ devGuildId }, 'Registered slash commands to dev guild');
    } else {
      await rest.put(Routes.applicationCommands(clientId!), { body: commands });
      log.info('Registered slash commands globally');
    }
  } catch (err) {
    log.error({ err }, 'Failed to register slash commands');
  }
}

/**
 * Clean up all pending detection messages from before a restart.
 * In-memory pending event state doesn't survive restarts, so these
 * buttons would be non-functional — delete them to avoid confusion.
 */
async function cleanupPendingDetections(): Promise<void> {
  const pending = getAllPendingDetections();
  for (const detection of pending) {
    try {
      const channel = await client.channels.fetch(detection.channel_id);
      if (channel?.isTextBased() && 'messages' in channel) {
        const msg = await channel.messages.fetch(detection.detection_message_id);
        await msg.delete();
      }
    } catch (err) {
      log.debug({ err, detectionMessageId: detection.detection_message_id },
        'Stale detection message already gone');
    }
    removePendingDetection(detection.detection_message_id);
  }
  if (pending.length > 0) {
    log.info({ count: pending.length }, 'Cleaned up pending detection messages from previous session');
  }
}

/**
 * The NLP sidecar is required for parsing. With only a 2s request timeout, a
 * misconfigured URL otherwise shows up as event detection quietly doing
 * nothing, possibly hours later. Say so at boot instead.
 */
async function preflightNlp(): Promise<void> {
  const { ok, url, detail } = await checkNlpService();
  if (ok) {
    log.info({ url }, 'NLP service reachable');
  } else {
    log.error({ url, detail },
      'NLP service is NOT reachable — event parsing will fail until it is. Check NLP_SERVICE_URL.');
  }
}

client.once(Events.ClientReady, async (readyClient) => {
  log.info({ user: readyClient.user.tag, guilds: readyClient.guilds.cache.size }, 'Logged in');
  startHeartbeat(readyClient);
  await registerCommands();
  await preflightNlp();
  await cleanupPendingDetections();
  startPruning();
});

client.on(Events.InteractionCreate, routeInteraction);
client.on(Events.MessageCreate, handleMessage);
client.on(Events.MessageReactionAdd, handleReactionAdd);
client.on(Events.GuildScheduledEventUserAdd, handleScheduledEventUserAdd);
client.on(Events.MessageDelete, handleMessageDelete);
client.on(Events.GuildScheduledEventDelete, handleScheduledEventDelete);
client.on(Events.ThreadDelete, handleThreadDelete);

client.on(Events.Error, (err) => log.error({ err }, 'Discord client error'));
client.on(Events.ShardDisconnect, (event, shardId) =>
  log.warn({ shardId, code: event.code }, 'Shard disconnected'));
client.on(Events.ShardReconnecting, (shardId) => log.info({ shardId }, 'Shard reconnecting'));

process.on('unhandledRejection', (err) => log.error({ err }, 'Unhandled promise rejection'));
process.on('uncaughtException', (err) => {
  log.fatal({ err }, 'Uncaught exception — exiting');
  process.exit(1);
});

// Graceful shutdown
let shuttingDown = false;

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;

  log.info({ signal }, 'Shutting down');
  stopPruning();
  stopHeartbeat();

  try {
    await client.destroy();
  } catch (err) {
    log.warn({ err }, 'Error closing Discord connection');
  }

  closeDatabase();
  log.info('Shutdown complete');
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

client.login(token).catch((err) => {
  log.fatal({ err }, 'Failed to log in to Discord');
  process.exit(1);
});

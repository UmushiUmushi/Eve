import type { Migration } from '../migrator.js';

const migration: Migration = {
  id: 1,
  name: 'initial_schema',
  up: `
    CREATE TABLE IF NOT EXISTS guild_config (
      guild_id      TEXT PRIMARY KEY,
      default_emoji TEXT NOT NULL DEFAULT '🎟️',
      timezone      TEXT NOT NULL DEFAULT 'America/Los_Angeles'
    );

    CREATE TABLE IF NOT EXISTS watched_channels (
      guild_id   TEXT NOT NULL,
      channel_id TEXT NOT NULL,
      PRIMARY KEY (guild_id, channel_id)
    );

    CREATE TABLE IF NOT EXISTS trigger_roles (
      guild_id TEXT NOT NULL,
      role_id  TEXT NOT NULL,
      PRIMARY KEY (guild_id, role_id)
    );

    CREATE TABLE IF NOT EXISTS tracked_events (
      id                 INTEGER PRIMARY KEY AUTOINCREMENT,
      guild_id           TEXT NOT NULL,
      channel_id         TEXT NOT NULL,
      message_id         TEXT NOT NULL UNIQUE,
      thread_id          TEXT NOT NULL,
      scheduled_event_id TEXT,
      rsvp_emoji         TEXT NOT NULL,
      created_by         TEXT NOT NULL,
      created_at         TEXT NOT NULL DEFAULT (datetime('now')),
      event_end          TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_tracked_thread    ON tracked_events(thread_id);
    CREATE INDEX IF NOT EXISTS idx_tracked_scheduled ON tracked_events(scheduled_event_id);
    CREATE INDEX IF NOT EXISTS idx_tracked_guild     ON tracked_events(guild_id);

    CREATE TABLE IF NOT EXISTS pending_detections (
      guild_id             TEXT NOT NULL,
      channel_id           TEXT NOT NULL,
      detection_message_id TEXT NOT NULL,
      original_message_id  TEXT NOT NULL,
      created_at           TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (detection_message_id)
    );

    CREATE INDEX IF NOT EXISTS idx_pending_created ON pending_detections(created_at);
  `,
  down: `
    DROP TABLE IF EXISTS pending_detections;
    DROP TABLE IF EXISTS tracked_events;
    DROP TABLE IF EXISTS trigger_roles;
    DROP TABLE IF EXISTS watched_channels;
    DROP TABLE IF EXISTS guild_config;
  `,
};

export default migration;

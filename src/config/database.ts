import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { runMigrations } from './migrator.js';
import { migrations } from './migrations/index.js';

const DB_PATH = path.join(process.cwd(), 'data', 'eve.db');

let db: Database.Database;

export function getDatabase(): Database.Database {
  if (!db) {
    const dir = path.dirname(DB_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    db = new Database(DB_PATH);
    db.pragma('journal_mode = WAL');
    runMigrations(db, migrations);
  }
  return db;
}

// --- Guild Config ---

export function getGuildConfig(guildId: string) {
  const db = getDatabase();
  let config = db.prepare('SELECT * FROM guild_config WHERE guild_id = ?').get(guildId) as
    | { guild_id: string; default_emoji: string; timezone: string }
    | undefined;
  if (!config) {
    db.prepare('INSERT INTO guild_config (guild_id) VALUES (?)').run(guildId);
    config = db.prepare('SELECT * FROM guild_config WHERE guild_id = ?').get(guildId) as {
      guild_id: string;
      default_emoji: string;
      timezone: string;
    };
  }
  return config!;
}

export function setGuildEmoji(guildId: string, emoji: string): void {
  getGuildConfig(guildId); // ensure row exists
  getDatabase().prepare('UPDATE guild_config SET default_emoji = ? WHERE guild_id = ?').run(emoji, guildId);
}

export function setGuildTimezone(guildId: string, timezone: string): void {
  getGuildConfig(guildId);
  getDatabase().prepare('UPDATE guild_config SET timezone = ? WHERE guild_id = ?').run(timezone, guildId);
}

// --- Watched Channels ---

export function addWatchedChannel(guildId: string, channelId: string): void {
  getDatabase()
    .prepare('INSERT OR IGNORE INTO watched_channels (guild_id, channel_id) VALUES (?, ?)')
    .run(guildId, channelId);
}

export function removeWatchedChannel(guildId: string, channelId: string): boolean {
  const result = getDatabase()
    .prepare('DELETE FROM watched_channels WHERE guild_id = ? AND channel_id = ?')
    .run(guildId, channelId);
  return result.changes > 0;
}

export function getWatchedChannels(guildId: string): string[] {
  const rows = getDatabase()
    .prepare('SELECT channel_id FROM watched_channels WHERE guild_id = ?')
    .all(guildId) as { channel_id: string }[];
  return rows.map((r) => r.channel_id);
}

export function isWatchedChannel(guildId: string, channelId: string): boolean {
  const row = getDatabase()
    .prepare('SELECT 1 FROM watched_channels WHERE guild_id = ? AND channel_id = ?')
    .get(guildId, channelId);
  return !!row;
}

// --- Trigger Roles ---

export function setTriggerRole(guildId: string, roleId: string): void {
  const db = getDatabase();
  db.prepare('DELETE FROM trigger_roles WHERE guild_id = ?').run(guildId);
  db.prepare('INSERT INTO trigger_roles (guild_id, role_id) VALUES (?, ?)').run(guildId, roleId);
}

export function getTriggerRole(guildId: string): string | null {
  const row = getDatabase()
    .prepare('SELECT role_id FROM trigger_roles WHERE guild_id = ?')
    .get(guildId) as { role_id: string } | undefined;
  return row?.role_id ?? null;
}

// --- Tracked Events ---

export interface TrackedEventRow {
  id: number;
  guild_id: string;
  channel_id: string;
  message_id: string;
  thread_id: string;
  scheduled_event_id: string | null;
  rsvp_emoji: string;
  created_by: string;
  created_at: string;
  event_end: string | null;
}

export function addTrackedEvent(
  guildId: string,
  channelId: string,
  messageId: string,
  threadId: string,
  scheduledEventId: string | null,
  rsvpEmoji: string,
  createdBy: string,
  eventEnd: string | null,
): number {
  const result = getDatabase()
    .prepare(
      `INSERT INTO tracked_events (guild_id, channel_id, message_id, thread_id, scheduled_event_id, rsvp_emoji, created_by, event_end)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(guildId, channelId, messageId, threadId, scheduledEventId, rsvpEmoji, createdBy, eventEnd);
  return result.lastInsertRowid as number;
}

export function getTrackedEventByMessage(messageId: string): TrackedEventRow | undefined {
  return getDatabase()
    .prepare('SELECT * FROM tracked_events WHERE message_id = ?')
    .get(messageId) as TrackedEventRow | undefined;
}

export function getTrackedEventByScheduledEvent(scheduledEventId: string): TrackedEventRow | undefined {
  return getDatabase()
    .prepare('SELECT * FROM tracked_events WHERE scheduled_event_id = ?')
    .get(scheduledEventId) as TrackedEventRow | undefined;
}

export function removeTrackedEvent(messageId: string): boolean {
  const result = getDatabase()
    .prepare('DELETE FROM tracked_events WHERE message_id = ?')
    .run(messageId);
  return result.changes > 0;
}

export function clearScheduledEventId(messageId: string): void {
  getDatabase()
    .prepare('UPDATE tracked_events SET scheduled_event_id = NULL WHERE message_id = ?')
    .run(messageId);
}

export function getExpiredTrackedEvents(days: number): TrackedEventRow[] {
  return getDatabase()
    .prepare(
      `SELECT * FROM tracked_events WHERE event_end IS NOT NULL AND event_end < datetime('now', ? || ' days')`,
    )
    .all(-days) as TrackedEventRow[];
}

// --- Pending Detections ---

export function addPendingDetection(
  guildId: string,
  channelId: string,
  detectionMessageId: string,
  originalMessageId: string,
): void {
  getDatabase()
    .prepare(
      `INSERT OR REPLACE INTO pending_detections (guild_id, channel_id, detection_message_id, original_message_id)
       VALUES (?, ?, ?, ?)`,
    )
    .run(guildId, channelId, detectionMessageId, originalMessageId);
}

export function removePendingDetection(detectionMessageId: string): boolean {
  const result = getDatabase()
    .prepare('DELETE FROM pending_detections WHERE detection_message_id = ?')
    .run(detectionMessageId);
  return result.changes > 0;
}

export function getExpiredPendingDetections() {
  return getDatabase()
    .prepare(
      `SELECT * FROM pending_detections WHERE created_at < datetime('now', '-24 hours')`,
    )
    .all() as {
    guild_id: string;
    channel_id: string;
    detection_message_id: string;
    original_message_id: string;
    created_at: string;
  }[];
}

export function getAllPendingDetections() {
  return getDatabase()
    .prepare(`SELECT * FROM pending_detections`)
    .all() as {
    guild_id: string;
    channel_id: string;
    detection_message_id: string;
    original_message_id: string;
    created_at: string;
  }[];
}

export function closeDatabase(): void {
  if (db) {
    db.close();
  }
}

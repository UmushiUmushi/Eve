import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { runMigrations } from './migrator.js';
import { migrations } from './migrations/index.js';
import { log } from '../util/log.js';

function resolveDbPath(): string {
  return process.env.EVE_DB_PATH ?? path.join(process.cwd(), 'data', 'eve.db');
}

let db: Database.Database | undefined;

export function getDatabase(): Database.Database {
  if (!db) {
    const dbPath = resolveDbPath();

    // ':memory:' is used by tests — it has no directory to create.
    if (dbPath !== ':memory:') {
      const dir = path.dirname(dbPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    }

    db = new Database(dbPath);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    // WAL still blocks on writer contention; the pruner's interval timer can
    // collide with an interaction handler.
    db.pragma('busy_timeout = 5000');

    const applied = runMigrations(db, migrations);
    if (applied > 0) {
      log.info({ applied, dbPath }, 'Applied database migrations');
    }
  }
  return db;
}

/**
 * Initialize the database eagerly, before the bot connects to Discord.
 *
 * Without this, the first query happens inside the ClientReady handler, so a
 * migration failure surfaces as an unhandled rejection on an already-online
 * bot: Eve appears in the member list and every database-backed action fails.
 */
export function initDatabase(): void {
  getDatabase();
}

export function closeDatabase(): void {
  if (db) {
    db.close();
    db = undefined;
  }
}

/** Test helper — drops the cached handle so the next call re-opens and re-migrates. */
export function resetDatabase(): void {
  closeDatabase();
}

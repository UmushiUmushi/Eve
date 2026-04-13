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

export function closeDatabase(): void {
  if (db) {
    db.close();
  }
}

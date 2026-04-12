import Database from 'better-sqlite3';
import crypto from 'crypto';

export interface Migration {
  id: number;
  name: string;
  up: (db: Database.Database) => void;
  down: (db: Database.Database) => void;
}

interface MigrationRecord {
  id: number;
  name: string;
  checksum: string;
  applied_at: string;
}

function ensureMigrationsTable(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS migrations (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      checksum TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);
}

function checksum(fn: (db: Database.Database) => void): string {
  return crypto.createHash('sha256').update(fn.toString()).digest('hex').slice(0, 16);
}

export function runMigrations(db: Database.Database, migrations: Migration[]): void {
  ensureMigrationsTable(db);

  // Sort by id to guarantee order
  const sorted = [...migrations].sort((a, b) => a.id - b.id);

  const applied = db.prepare('SELECT * FROM migrations ORDER BY id').all() as MigrationRecord[];
  const appliedMap = new Map(applied.map((r) => [r.id, r]));

  // Verify checksums of already-applied migrations
  for (const record of applied) {
    const migration = sorted.find((m) => m.id === record.id);
    if (!migration) {
      throw new Error(
        `Migration ${record.id} (${record.name}) was previously applied but no longer exists in code. ` +
        `Do not delete migrations — add a new one to undo changes.`,
      );
    }
    const expected = checksum(migration.up);
    if (expected !== record.checksum) {
      throw new Error(
        `Checksum mismatch for migration ${record.id} (${record.name}). ` +
        `Applied: ${record.checksum}, current: ${expected}. ` +
        `Do not edit applied migrations — add a new one instead.`,
      );
    }
  }

  // Apply pending migrations
  for (const migration of sorted) {
    if (appliedMap.has(migration.id)) continue;

    console.log(`Applying migration ${migration.id}: ${migration.name}`);
    const hash = checksum(migration.up);

    const runInTransaction = db.transaction(() => {
      migration.up(db);
      db.prepare('INSERT INTO migrations (id, name, checksum) VALUES (?, ?, ?)').run(
        migration.id,
        migration.name,
        hash,
      );
    });

    runInTransaction();
  }
}

export function rollbackMigration(db: Database.Database, migrations: Migration[]): void {
  ensureMigrationsTable(db);

  const applied = db.prepare('SELECT * FROM migrations ORDER BY id DESC LIMIT 1').all() as MigrationRecord[];
  if (applied.length === 0) {
    console.log('No migrations to roll back.');
    return;
  }

  const last = applied[0];
  const migration = migrations.find((m) => m.id === last.id);
  if (!migration) {
    throw new Error(`Cannot roll back migration ${last.id} (${last.name}) — not found in code.`);
  }

  console.log(`Rolling back migration ${migration.id}: ${migration.name}`);

  const runInTransaction = db.transaction(() => {
    migration.down(db);
    db.prepare('DELETE FROM migrations WHERE id = ?').run(migration.id);
  });

  runInTransaction();
}

import Database from 'better-sqlite3';
import crypto from 'crypto';

/**
 * A migration is plain SQL, not a function.
 *
 * Checksums are derived from the `up` string. An earlier version of this
 * migrator hashed `fn.toString()`, which produced different values under
 * `tsx` (TypeScript source) and `node dist/` (tsc output — re-indented and
 * type-stripped). A database migrated in development then refused to start
 * in the container. SQL strings are identical in both runtimes and survive
 * reformatting of the surrounding file.
 */
export interface Migration {
  id: number;
  name: string;
  up: string;
  down: string;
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

export function checksum(sql: string): string {
  return crypto.createHash('sha256').update(sql).digest('hex').slice(0, 16);
}

export interface MigrationStatus {
  id: number;
  name: string;
  applied: boolean;
  appliedAt: string | null;
}

export function getMigrationStatus(db: Database.Database, migrations: Migration[]): MigrationStatus[] {
  ensureMigrationsTable(db);
  const applied = db.prepare('SELECT * FROM migrations ORDER BY id').all() as MigrationRecord[];
  const appliedMap = new Map(applied.map((r) => [r.id, r]));

  return [...migrations]
    .sort((a, b) => a.id - b.id)
    .map((m) => ({
      id: m.id,
      name: m.name,
      applied: appliedMap.has(m.id),
      appliedAt: appliedMap.get(m.id)?.applied_at ?? null,
    }));
}

export function runMigrations(db: Database.Database, migrations: Migration[]): number {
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
  let count = 0;
  for (const migration of sorted) {
    if (appliedMap.has(migration.id)) continue;

    const hash = checksum(migration.up);

    const runInTransaction = db.transaction(() => {
      db.exec(migration.up);
      db.prepare('INSERT INTO migrations (id, name, checksum) VALUES (?, ?, ?)').run(
        migration.id,
        migration.name,
        hash,
      );
    });

    runInTransaction();
    count++;
  }

  return count;
}

export function rollbackMigration(db: Database.Database, migrations: Migration[]): Migration | null {
  ensureMigrationsTable(db);

  const applied = db.prepare('SELECT * FROM migrations ORDER BY id DESC LIMIT 1').all() as MigrationRecord[];
  if (applied.length === 0) {
    return null;
  }

  const last = applied[0];
  const migration = migrations.find((m) => m.id === last.id);
  if (!migration) {
    throw new Error(`Cannot roll back migration ${last.id} (${last.name}) — not found in code.`);
  }

  const runInTransaction = db.transaction(() => {
    db.exec(migration.down);
    db.prepare('DELETE FROM migrations WHERE id = ?').run(migration.id);
  });

  runInTransaction();
  return migration;
}

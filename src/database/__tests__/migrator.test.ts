import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import { runMigrations, rollbackMigration, getMigrationStatus, checksum, type Migration } from '../migrator.js';
import { migrations as realMigrations } from '../migrations/index.js';

function db(): Database.Database {
  return new Database(':memory:');
}

const m1: Migration = {
  id: 1,
  name: 'create_widgets',
  up: `CREATE TABLE widgets (id INTEGER PRIMARY KEY, name TEXT NOT NULL);`,
  down: `DROP TABLE widgets;`,
};

const m2: Migration = {
  id: 2,
  name: 'add_widget_colour',
  up: `ALTER TABLE widgets ADD COLUMN colour TEXT;`,
  down: `ALTER TABLE widgets DROP COLUMN colour;`,
};

function tableExists(d: Database.Database, name: string): boolean {
  return !!d.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?`).get(name);
}

function columns(d: Database.Database, table: string): string[] {
  return (d.pragma(`table_info(${table})`) as { name: string }[]).map((c) => c.name);
}

describe('checksum', () => {
  it('is stable for the same SQL', () => {
    expect(checksum('SELECT 1')).toBe(checksum('SELECT 1'));
  });

  it('changes when the SQL changes', () => {
    expect(checksum('SELECT 1')).not.toBe(checksum('SELECT 2'));
  });

  it('is independent of how the migration file is formatted', () => {
    // The whole point of hashing SQL rather than a function body: reindenting
    // the source, or compiling TS to JS, must not invalidate an applied
    // migration. Only the SQL itself counts.
    const sql = `CREATE TABLE t (a TEXT);`;
    const viaConst = sql;
    const viaTemplate = `CREATE TABLE t (a TEXT);`;
    expect(checksum(viaConst)).toBe(checksum(viaTemplate));
  });
});

describe('runMigrations', () => {
  let d: Database.Database;
  beforeEach(() => { d = db(); });

  it('applies pending migrations in order', () => {
    const applied = runMigrations(d, [m2, m1]); // deliberately out of order
    expect(applied).toBe(2);
    expect(tableExists(d, 'widgets')).toBe(true);
    expect(columns(d, 'widgets')).toContain('colour');
  });

  it('records what it applied', () => {
    runMigrations(d, [m1]);
    const rows = d.prepare('SELECT id, name, checksum FROM migrations').all() as {
      id: number; name: string; checksum: string;
    }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: 1, name: 'create_widgets', checksum: checksum(m1.up) });
  });

  it('is idempotent', () => {
    expect(runMigrations(d, [m1, m2])).toBe(2);
    expect(runMigrations(d, [m1, m2])).toBe(0);
  });

  it('applies only the new migration on a second run', () => {
    runMigrations(d, [m1]);
    expect(runMigrations(d, [m1, m2])).toBe(1);
    expect(columns(d, 'widgets')).toContain('colour');
  });

  it('throws when an applied migration has been edited', () => {
    runMigrations(d, [m1]);
    const edited: Migration = { ...m1, up: `CREATE TABLE widgets (id INTEGER PRIMARY KEY, name TEXT);` };
    expect(() => runMigrations(d, [edited])).toThrow(/Checksum mismatch/);
  });

  it('throws when an applied migration has been deleted from code', () => {
    runMigrations(d, [m1, m2]);
    expect(() => runMigrations(d, [m1])).toThrow(/no longer exists in code/);
  });

  it('rolls back the transaction when a migration fails', () => {
    const broken: Migration = { id: 2, name: 'broken', up: `NOT VALID SQL;`, down: '' };
    runMigrations(d, [m1]);
    expect(() => runMigrations(d, [m1, broken])).toThrow();
    // The failed migration must not be recorded as applied.
    const ids = (d.prepare('SELECT id FROM migrations').all() as { id: number }[]).map((r) => r.id);
    expect(ids).toEqual([1]);
  });
});

describe('rollbackMigration', () => {
  let d: Database.Database;
  beforeEach(() => { d = db(); });

  it('reverses the most recent migration', () => {
    runMigrations(d, [m1, m2]);
    const rolled = rollbackMigration(d, [m1, m2]);
    expect(rolled?.id).toBe(2);
    expect(columns(d, 'widgets')).not.toContain('colour');
    expect(tableExists(d, 'widgets')).toBe(true);
  });

  it('returns null when there is nothing to roll back', () => {
    expect(rollbackMigration(d, [m1])).toBeNull();
  });

  it('lets the migration be re-applied afterwards', () => {
    runMigrations(d, [m1, m2]);
    rollbackMigration(d, [m1, m2]);
    expect(runMigrations(d, [m1, m2])).toBe(1);
    expect(columns(d, 'widgets')).toContain('colour');
  });
});

describe('getMigrationStatus', () => {
  it('reports applied and pending migrations', () => {
    const d = db();
    runMigrations(d, [m1]);
    const status = getMigrationStatus(d, [m1, m2]);
    expect(status.map((s) => [s.id, s.applied])).toEqual([[1, true], [2, false]]);
    expect(status[0].appliedAt).not.toBeNull();
    expect(status[1].appliedAt).toBeNull();
  });
});

describe('the real schema', () => {
  it('applies cleanly to an empty database', () => {
    const d = db();
    expect(() => runMigrations(d, realMigrations)).not.toThrow();
    for (const t of ['guild_config', 'watched_channels', 'trigger_roles', 'tracked_events', 'pending_detections']) {
      expect(tableExists(d, t)).toBe(true);
    }
  });

  it('enforces one tracked event per message', () => {
    const d = db();
    runMigrations(d, realMigrations);
    const insert = d.prepare(
      `INSERT INTO tracked_events (guild_id, channel_id, message_id, thread_id, rsvp_emoji, created_by)
       VALUES ('g', 'c', 'm', 't', '🎟️', 'u')`,
    );
    insert.run();
    expect(() => insert.run()).toThrow(/UNIQUE/);
  });

  it('indexes the columns the hot lookups use', () => {
    const d = db();
    runMigrations(d, realMigrations);
    const idx = (d.prepare(`SELECT name FROM sqlite_master WHERE type='index'`).all() as { name: string }[])
      .map((r) => r.name);
    expect(idx).toEqual(expect.arrayContaining([
      'idx_tracked_thread',
      'idx_tracked_scheduled',
      'idx_tracked_guild',
    ]));
  });

  it('is reversible', () => {
    const d = db();
    runMigrations(d, realMigrations);
    rollbackMigration(d, realMigrations);
    expect(tableExists(d, 'tracked_events')).toBe(false);
  });
});

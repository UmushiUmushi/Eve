/**
 * Migration CLI — `npm run db:status | db:migrate | db:rollback`.
 *
 * Uses plain console output rather than the structured logger: this is an
 * interactive operator tool, not something a log collector reads.
 */
import 'dotenv/config';
import { getDatabase, closeDatabase } from './connection.js';
import { getMigrationStatus, rollbackMigration } from './migrator.js';
import { migrations } from './migrations/index.js';

function status(): void {
  const db = getDatabase();
  const rows = getMigrationStatus(db, migrations);
  console.log('\n  id  status    name                 applied at');
  console.log('  ─────────────────────────────────────────────────────────');
  for (const r of rows) {
    const mark = r.applied ? 'applied' : 'pending';
    console.log(
      `  ${String(r.id).padStart(3)}  ${mark.padEnd(9)} ${r.name.padEnd(20)} ${r.appliedAt ?? '—'}`,
    );
  }
  const pending = rows.filter((r) => !r.applied).length;
  console.log(`\n  ${rows.length} migration(s), ${pending} pending\n`);
}

function migrate(): void {
  // getDatabase() runs pending migrations as part of opening the connection.
  const db = getDatabase();
  const rows = getMigrationStatus(db, migrations);
  console.log(`Schema up to date — ${rows.length} migration(s) applied.`);
}

function rollback(): void {
  const db = getDatabase();
  const rolled = rollbackMigration(db, migrations);
  if (!rolled) {
    console.log('No migrations to roll back.');
    return;
  }
  console.log(`Rolled back migration ${rolled.id}: ${rolled.name}`);
}

const command = process.argv[2] ?? 'status';

try {
  switch (command) {
    case 'status':
      status();
      break;
    case 'migrate':
      migrate();
      break;
    case 'rollback':
      rollback();
      break;
    default:
      console.error(`Unknown command: ${command}\nUsage: db:status | db:migrate | db:rollback`);
      process.exit(1);
  }
  closeDatabase();
} catch (err) {
  console.error(`Migration command failed: ${err instanceof Error ? err.message : String(err)}`);
  closeDatabase();
  process.exit(1);
}

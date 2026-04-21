import type { Migration } from '../migrator.js';

const migration: Migration = {
  id: 3,
  name: 'add_guild_language',
  up: (db) => {
    db.exec(`ALTER TABLE guild_config ADD COLUMN language TEXT NOT NULL DEFAULT 'auto'`);
  },
  down: (db) => {
    db.exec(`ALTER TABLE guild_config DROP COLUMN language`);
  },
};

export default migration;

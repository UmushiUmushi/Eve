import type { Migration } from '../migrator.js';

const migration: Migration = {
  id: 4,
  name: 'remove_guild_language',
  up: (db) => {
    db.exec(`ALTER TABLE guild_config DROP COLUMN language`);
  },
  down: (db) => {
    db.exec(`ALTER TABLE guild_config ADD COLUMN language TEXT NOT NULL DEFAULT 'auto'`);
  },
};

export default migration;

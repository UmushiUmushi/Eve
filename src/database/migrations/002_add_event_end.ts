import type { Migration } from '../migrator.js';

const migration: Migration = {
  id: 2,
  name: 'add_event_end',
  up: (db) => {
    db.exec(`ALTER TABLE tracked_events ADD COLUMN event_end TEXT`);
  },
  down: (db) => {
    db.exec(`ALTER TABLE tracked_events DROP COLUMN event_end`);
  },
};

export default migration;

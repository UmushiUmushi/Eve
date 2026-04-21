import type { Migration } from '../migrator.js';
import m001 from './001_initial_schema.js';
import m002 from './002_add_event_end.js';
import m003 from './003_add_guild_language.js';
import m004 from './004_remove_guild_language.js';

export const migrations: Migration[] = [m001, m002, m003, m004];

import type { Migration } from '../migrator.js';
import m001 from './001_initial_schema.js';
import m002 from './002_add_event_end.js';

export const migrations: Migration[] = [m001, m002];

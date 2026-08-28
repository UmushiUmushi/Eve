import type { Migration } from '../migrator.js';
import m001 from './001_initial_schema.js';

export const migrations: Migration[] = [m001];

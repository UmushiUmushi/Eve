import { getExpiredTrackedEvents, removeTrackedEvent } from '../database/queries.js';
import { log } from './log.js';

const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000; // every 6 hours
const PRUNE_AFTER_DAYS = 7; // remove events 7 days after they ended

let pruneTimer: NodeJS.Timeout | null = null;

function pruneExpiredEvents(): void {
  let expired;
  try {
    expired = getExpiredTrackedEvents(PRUNE_AFTER_DAYS);
  } catch (err) {
    // Runs on a timer with no caller to surface a rejection to.
    log.error({ err }, 'Pruning query failed');
    return;
  }
  if (expired.length === 0) return;

  for (const event of expired) {
    removeTrackedEvent(event.message_id);
  }
  log.info({ count: expired.length }, 'Pruned expired tracked events');
}

export function startPruning(): void {
  // Run once on startup
  pruneExpiredEvents();
  // Then on interval
  pruneTimer = setInterval(pruneExpiredEvents, PRUNE_INTERVAL_MS);
  pruneTimer.unref();
}

export function stopPruning(): void {
  if (pruneTimer) {
    clearInterval(pruneTimer);
    pruneTimer = null;
  }
}

import { getExpiredTrackedEvents, removeTrackedEvent } from '../database/queries.js';

const PRUNE_INTERVAL_MS = 6 * 60 * 60 * 1000; // every 6 hours
const PRUNE_AFTER_DAYS = 7; // remove events 7 days after they ended

let pruneTimer: NodeJS.Timeout | null = null;

function pruneExpiredEvents(): void {
  const expired = getExpiredTrackedEvents(PRUNE_AFTER_DAYS);
  if (expired.length === 0) return;

  for (const event of expired) {
    removeTrackedEvent(event.message_id);
  }
  console.log(`Pruned ${expired.length} expired tracked event(s).`);
}

export function startPruning(): void {
  // Run once on startup
  pruneExpiredEvents();
  // Then on interval
  pruneTimer = setInterval(pruneExpiredEvents, PRUNE_INTERVAL_MS);
}

export function stopPruning(): void {
  if (pruneTimer) {
    clearInterval(pruneTimer);
    pruneTimer = null;
  }
}

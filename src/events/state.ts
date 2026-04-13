import { PendingEvent, PendingDeletion, DeleteFlowInfo, TrackedEvent } from '../types.js';

// --- Event creation state ---

// In-memory store of pending events, keyed by original message ID
export const pendingEvents = new Map<string, PendingEvent>();

// Timeout handles for auto-deleting detection messages (shared by create + delete flows)
export const cleanupTimeouts = new Map<string, NodeJS.Timeout>();

// --- Event deletion state ---

// In-memory store of pending deletions, keyed by tracked event message ID
export const pendingDeletions = new Map<string, PendingDeletion>();

export function startDeleteFlow(tracked: TrackedEvent, info: DeleteFlowInfo, detectionMessageId?: string): void {
  pendingDeletions.set(tracked.message_id, {
    tracked,
    info,
    detectionMessageId,
  });
}

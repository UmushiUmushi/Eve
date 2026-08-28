import pino from 'pino';
import crypto from 'crypto';

/**
 * Structured logging for Eve.
 *
 * JSON to stdout so the container runtime can collect it. Every interaction
 * handler should derive a child logger carrying its Discord context, so a
 * failure can be traced back to a specific guild, user and message.
 */

const isTest = process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';

export const log = pino({
  level: process.env.LOG_LEVEL ?? (isTest ? 'silent' : 'info'),
  base: undefined, // drop pid/hostname — not useful in a single-process container
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: ['token', 'DISCORD_TOKEN', '*.token', '*.DISCORD_TOKEN'],
    censor: '[redacted]',
  },
});

export type Logger = pino.Logger;

export interface DiscordContext {
  guildId?: string | null;
  channelId?: string | null;
  userId?: string | null;
  messageId?: string | null;
}

/** Derive a child logger carrying Discord context for one interaction or event. */
export function contextLogger(ctx: DiscordContext): Logger {
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(ctx)) {
    if (v) clean[k] = v;
  }
  return log.child(clean);
}

/**
 * Short, user-quotable id for correlating a Discord error message with a log line.
 * Users can paste this into a bug report; it is meaningless on its own.
 */
export function correlationId(): string {
  return crypto.randomBytes(4).toString('hex');
}

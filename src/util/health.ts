import fs from 'fs';
import path from 'path';
import type { Client } from 'discord.js';
import { log } from './log.js';

/**
 * Liveness heartbeat.
 *
 * The container health check reads the file this writes and asserts it is both
 * recent and marked ready. The previous check was `node -e "process.exit(0)"`,
 * which exits 0 unconditionally — it proved the image contained a working Node
 * binary and nothing about the bot. That matters because the rolling-restart
 * sequence stops the old container once the new one reports healthy, so a
 * container that never reaches Discord could retire a working one.
 *
 * A file rather than an HTTP endpoint: no port to allocate or expose, and it
 * fails closed if the event loop is blocked.
 */

const HEARTBEAT_INTERVAL_MS = 15_000;

export function heartbeatPath(): string {
  return process.env.EVE_HEARTBEAT_PATH ?? path.join(process.cwd(), 'data', 'heartbeat.json');
}

export interface Heartbeat {
  ready: boolean;
  wsStatus: number;
  ping: number;
  ts: number;
}

let timer: NodeJS.Timeout | null = null;

function write(client: Client): void {
  const beat: Heartbeat = {
    ready: client.isReady(),
    wsStatus: client.ws.status,
    ping: Math.round(client.ws.ping),
    ts: Date.now(),
  };

  try {
    const file = heartbeatPath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(beat));
  } catch (err) {
    log.warn({ err }, 'Failed to write heartbeat file');
  }
}

export function startHeartbeat(client: Client): void {
  write(client);
  timer = setInterval(() => write(client), HEARTBEAT_INTERVAL_MS);
  // Don't hold the process open on this timer alone.
  timer.unref();
}

export function stopHeartbeat(): void {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  try {
    fs.rmSync(heartbeatPath(), { force: true });
  } catch {
    // Best effort — the container is going away regardless.
  }
}

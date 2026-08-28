/**
 * Container health check entrypoint — `node dist/health-check.js`.
 *
 * Exits 0 only when the bot has written a recent heartbeat AND reports itself
 * connected to the Discord gateway. Anything else is a failure, so an
 * unhealthy container is never promoted over a working one.
 */
import fs from 'fs';
import { heartbeatPath, type Heartbeat } from './util/health.js';

// Three missed 15s heartbeats.
const MAX_AGE_MS = 45_000;

function fail(reason: string): never {
  console.error(`unhealthy: ${reason}`);
  process.exit(1);
}

let raw: string;
try {
  raw = fs.readFileSync(heartbeatPath(), 'utf8');
} catch {
  fail('no heartbeat file — bot has not reached ClientReady');
}

let beat: Heartbeat;
try {
  beat = JSON.parse(raw) as Heartbeat;
} catch {
  fail('heartbeat file is not readable JSON');
}

const age = Date.now() - beat.ts;
if (age > MAX_AGE_MS) fail(`heartbeat is stale (${Math.round(age / 1000)}s old)`);
if (!beat.ready) fail('bot is not ready — gateway not connected');

console.log(`healthy: gateway ready, ping ${beat.ping}ms, heartbeat ${Math.round(age / 1000)}s old`);
process.exit(0);

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Client } from 'discord.js';
import { startHeartbeat, stopHeartbeat, heartbeatPath, type Heartbeat } from '../health.js';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eve-hb-'));
  process.env.EVE_HEARTBEAT_PATH = path.join(dir, 'heartbeat.json');
});

afterEach(() => {
  stopHeartbeat();
  delete process.env.EVE_HEARTBEAT_PATH;
  fs.rmSync(dir, { recursive: true, force: true });
});

function client(ready: boolean): Client {
  return {
    isReady: () => ready,
    ws: { status: ready ? 0 : 5, ping: 42.6 },
  } as unknown as Client;
}

function read(): Heartbeat {
  return JSON.parse(fs.readFileSync(heartbeatPath(), 'utf8')) as Heartbeat;
}

describe('heartbeatPath', () => {
  it('honours EVE_HEARTBEAT_PATH', () => {
    expect(heartbeatPath()).toBe(path.join(dir, 'heartbeat.json'));
  });

  it('defaults under the data directory', () => {
    delete process.env.EVE_HEARTBEAT_PATH;
    expect(heartbeatPath()).toContain(path.join('data', 'heartbeat.json'));
  });
});

describe('startHeartbeat', () => {
  it('writes immediately rather than waiting for the first interval', () => {
    startHeartbeat(client(true));
    expect(fs.existsSync(heartbeatPath())).toBe(true);
  });

  it('records readiness, gateway status and a timestamp', () => {
    const before = Date.now();
    startHeartbeat(client(true));
    const beat = read();
    expect(beat.ready).toBe(true);
    expect(beat.wsStatus).toBe(0);
    expect(beat.ping).toBe(43);
    expect(beat.ts).toBeGreaterThanOrEqual(before);
  });

  it('records a disconnected client as not ready', () => {
    startHeartbeat(client(false));
    expect(read().ready).toBe(false);
  });

  it('creates the parent directory if it is missing', () => {
    process.env.EVE_HEARTBEAT_PATH = path.join(dir, 'nested', 'deeper', 'heartbeat.json');
    startHeartbeat(client(true));
    expect(fs.existsSync(heartbeatPath())).toBe(true);
  });
});

describe('stopHeartbeat', () => {
  it('removes the file so a stopped bot cannot look healthy', () => {
    startHeartbeat(client(true));
    stopHeartbeat();
    expect(fs.existsSync(heartbeatPath())).toBe(false);
  });

  it('is safe to call when no heartbeat was started', () => {
    expect(() => stopHeartbeat()).not.toThrow();
  });
});

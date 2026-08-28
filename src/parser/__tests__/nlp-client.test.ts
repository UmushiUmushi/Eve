import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { callNlpService, checkNlpService } from '../nlp-client.js';

const originalFetch = globalThis.fetch;
const originalUrl = process.env.NLP_SERVICE_URL;

beforeEach(() => {
  process.env.NLP_SERVICE_URL = 'http://nlp.test:24000';
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  if (originalUrl === undefined) delete process.env.NLP_SERVICE_URL;
  else process.env.NLP_SERVICE_URL = originalUrl;
  vi.restoreAllMocks();
});

describe('callNlpService', () => {
  it('posts the request to /parse and returns the parsed body', async () => {
    const body = {
      title: 'Game Night', date: '2026-06-15', time: '19:00', location: 'The Park',
      confidence: { title: true, date: true, time: true, location: true },
    };
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => body });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await callNlpService({ text: 'Game night', timezone: 'UTC' });

    expect(result).toEqual(body);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://nlp.test:24000/parse');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body)).toEqual({ text: 'Game night', timezone: 'UTC' });
  });

  it('throws with the status when the service errors', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: false, status: 500, statusText: 'Internal Server Error',
    }) as unknown as typeof fetch;

    await expect(callNlpService({ text: 'x' })).rejects.toThrow(/500/);
  });

  it('propagates a network failure', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('fetch failed')) as unknown as typeof fetch;
    await expect(callNlpService({ text: 'x' })).rejects.toThrow('fetch failed');
  });

  it('reads the service URL at call time, not at import time', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({}) });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    process.env.NLP_SERVICE_URL = 'http://changed:9999';
    await callNlpService({ text: 'x' });
    expect(fetchMock.mock.calls[0][0]).toBe('http://changed:9999/parse');
  });
});

describe('checkNlpService', () => {
  it('reports ok when /health responds', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true }) as unknown as typeof fetch;
    const result = await checkNlpService();
    expect(result).toEqual({ ok: true, url: 'http://nlp.test:24000' });
  });

  it('reports the status code when health returns an error', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: false, status: 503 }) as unknown as typeof fetch;
    const result = await checkNlpService();
    expect(result.ok).toBe(false);
    expect(result.detail).toContain('503');
  });

  it('never throws when the service is unreachable', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('ECONNREFUSED')) as unknown as typeof fetch;
    const result = await checkNlpService();
    expect(result.ok).toBe(false);
    expect(result.detail).toContain('ECONNREFUSED');
  });
});

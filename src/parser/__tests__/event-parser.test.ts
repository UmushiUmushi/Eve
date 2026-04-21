import { describe, it, expect, vi, beforeEach } from 'vitest';
import { parseEventMessage } from '../event-parser.js';
import type { NlpResponse } from '../nlp-client.js';

// Mock the NLP client module
vi.mock('../nlp-client.js', () => ({
  callNlpService: vi.fn(),
}));

import { callNlpService } from '../nlp-client.js';
const mockCallNlpService = vi.mocked(callNlpService);

function mockNlpResponse(overrides: Partial<NlpResponse> = {}): NlpResponse {
  return {
    title: 'Event',
    date: '2026-04-10',
    time: '18:00',
    location: '',
    confidence: { title: false, date: false, time: false, location: false },
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('parseEventMessage', () => {
  describe('sidecar response mapping', () => {
    it('maps sidecar response to ParsedEventDetails', async () => {
      mockCallNlpService.mockResolvedValue(
        mockNlpResponse({
          title: 'Game Night',
          date: '2026-04-15',
          time: '19:00',
          location: 'Central Park',
          confidence: { title: true, date: true, time: true, location: true },
        }),
      );

      const result = await parseEventMessage('Game night at Central Park tomorrow at 7pm', 'America/Vancouver');
      expect(result.title).toBe('Game Night');
      expect(result.date).toBe('2026-04-15');
      expect(result.time).toBe('19:00');
      expect(result.location).toBe('Central Park');
      expect(result.description).toBe('Game night at Central Park tomorrow at 7pm');
      expect(result.confidence.title).toBe(true);
      expect(result.confidence.date).toBe(true);
      expect(result.confidence.time).toBe(true);
      expect(result.confidence.location).toBe(true);
    });

    it('preserves original content as description', async () => {
      const content = 'Game Night\nBring snacks and drinks!';
      mockCallNlpService.mockResolvedValue(mockNlpResponse({ title: 'Game Night' }));

      const result = await parseEventMessage(content, 'America/Vancouver');
      expect(result.description).toBe(content);
    });
  });

  describe('sidecar request parameters', () => {
    it('passes timezone to sidecar', async () => {
      mockCallNlpService.mockResolvedValue(mockNlpResponse());

      await parseEventMessage('Event tomorrow', 'America/Vancouver');
      expect(mockCallNlpService).toHaveBeenCalledWith({
        text: 'Event tomorrow',
        timezone: 'America/Vancouver',
        display_name: undefined,
      });
    });

    it('passes displayName to sidecar', async () => {
      mockCallNlpService.mockResolvedValue(mockNlpResponse());

      await parseEventMessage('Party at my place', 'America/Vancouver', 'Jordan');
      expect(mockCallNlpService).toHaveBeenCalledWith({
        text: 'Party at my place',
        timezone: 'America/Vancouver',
        display_name: 'Jordan',
      });
    });
  });

  describe('sidecar failure', () => {
    it('throws when sidecar is unreachable', async () => {
      mockCallNlpService.mockRejectedValue(new Error('fetch failed'));

      await expect(parseEventMessage('Event tomorrow', 'America/Vancouver')).rejects.toThrow('fetch failed');
    });

    it('throws when sidecar returns an error', async () => {
      mockCallNlpService.mockRejectedValue(new Error('NLP service returned 500: Internal Server Error'));

      await expect(parseEventMessage('Event', 'America/Vancouver')).rejects.toThrow('NLP service returned 500');
    });
  });

  describe('confidence flags', () => {
    it('passes through low confidence for defaults', async () => {
      mockCallNlpService.mockResolvedValue(
        mockNlpResponse({
          title: 'Event',
          confidence: { title: false, date: false, time: false, location: false },
        }),
      );

      const result = await parseEventMessage('random text', 'America/Vancouver');
      expect(result.confidence.title).toBe(false);
      expect(result.confidence.date).toBe(false);
      expect(result.confidence.time).toBe(false);
      expect(result.confidence.location).toBe(false);
    });

    it('passes through high confidence', async () => {
      mockCallNlpService.mockResolvedValue(
        mockNlpResponse({
          confidence: { title: true, date: true, time: true, location: true },
        }),
      );

      const result = await parseEventMessage('Party tomorrow at 7pm at the park', 'America/Vancouver');
      expect(result.confidence.title).toBe(true);
      expect(result.confidence.date).toBe(true);
      expect(result.confidence.time).toBe(true);
      expect(result.confidence.location).toBe(true);
    });
  });

  describe('time ranges', () => {
    it('passes through time range from sidecar', async () => {
      mockCallNlpService.mockResolvedValue(mockNlpResponse({ time: '19:00-22:00', confidence: { title: false, date: false, time: true, location: false } }));

      const result = await parseEventMessage('Event 7pm-10pm', 'America/Vancouver');
      expect(result.time).toBe('19:00-22:00');
    });
  });
});

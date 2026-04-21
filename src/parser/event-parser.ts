import { ParsedEventDetails } from '../types.js';
import { callNlpService } from './nlp-client.js';

export async function parseEventMessage(
  content: string,
  serverTimezone: string,
  displayName?: string,
): Promise<ParsedEventDetails> {
  const response = await callNlpService({
    text: content,
    timezone: serverTimezone,
    display_name: displayName,
  });

  return {
    title: response.title,
    date: response.date,
    time: response.time,
    location: response.location,
    description: content,
    confidence: response.confidence,
  };
}

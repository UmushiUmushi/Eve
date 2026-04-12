import * as chrono from 'chrono-node';
import nlp from 'compromise';
import { ParsedEventDetails } from '../types/index.js';

export function parseEventMessage(content: string, _serverTimezone: string, displayName?: string): ParsedEventDetails {
  const location = parseLocation(content);
  const title = parseTitle(content, location.value);
  const { date, time } = parseDateTime(content);

  return {
    title: capitalize(title.value),
    date: date.value,
    time: time.value,
    location: capitalize(replacePossessives(location.value, displayName)),
    description: content,
    confidence: {
      title: title.confident,
      date: date.confident,
      time: time.confident,
      location: location.confident,
    },
  };
}

interface Parsed {
  value: string;
  confident: boolean;
}

// --- Title ---

function parseTitle(content: string, locationHint?: string): Parsed {
  const lines = content.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return { value: 'Event', confident: false };

  // Take the first line, strip Discord mentions and URLs
  let firstLine = lines[0]
    .replace(/<@&?\d+>/g, '')
    .replace(/@everyone|@here/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .trim();

  if (!firstLine || firstLine.length < 3) {
    return { value: 'Event', confident: false };
  }

  // Use compromise to extract noun phrases as title candidates
  const doc = nlp(firstLine);
  const nouns = doc.nouns().out('array') as string[];

  // Filter out phrases that are purely date/time references, pronouns, or locations
  const candidates = nouns.filter((phrase: string) => {
    const lower = phrase.toLowerCase();
    // Skip pronouns and short filler words
    if (/^(i|we|we're|he|she|they|you|it|me|my|us|our)$/i.test(lower)) return false;
    // Skip pure date/time words
    if (/^(today|tomorrow|tonight|noon|midnight)$/i.test(lower)) return false;
    // Skip location-like phrases (possessives, "X's place", "the bar", etc.)
    if (/^(my\s+\w+|mine)\b/i.test(lower) && POSSESSIVE_LOCATION_NOUNS.test(lower)) return false;
    if (/^mine$/i.test(lower)) return false;
    if (POSSESSIVE_LOCATION_NOUNS.test(lower) && /('s|'s)\s/i.test(phrase)) return false;
    // Skip if it contains "at <location>" — the phrase is about a place, not an event
    if (/\bat\s+(my|the|mine)\b/i.test(lower)) return false;
    // Skip if it overlaps with the extracted location
    if (locationHint && locationHint.toLowerCase().includes(lower)) return false;
    // Skip if chrono fully parses it as a date/time
    const parsed = chrono.parse(lower);
    if (parsed.length > 0 && parsed[0].text.length === lower.length) return false;
    return true;
  });

  // Prefer longer phrases (more likely to be descriptive event names)
  candidates.sort((a, b) => b.length - a.length);

  // Strip trailing date/time/location content that compromise may include in the noun phrase
  let title = candidates.length > 0 ? candidates[0] : firstLine;
  title = title
    .replace(/\s*\bat\s+.+$/i, '') // strip "at <location/time>" suffixes
    .replace(/\s*\b(today|tomorrow|tonight|this|next|last)\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday|week|month|evening|morning|afternoon)\b.*$/i, '')
    .replace(/\s*\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|evening|morning|afternoon)\b.*$/i, '')
    .replace(/\s*\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\s+\d{1,2}.*$/i, '')
    .replace(/\s*\b(today|tomorrow|tonight)\b.*$/i, '')
    .replace(/\s*\b(noon|midnight)\b.*$/i, '')
    .replace(/[,\s]+$/, '')
    .trim();

  if (title.length > 100) title = title.substring(0, 100);
  if (title.length < 3) return { value: 'Event', confident: false };

  return { value: title, confident: true };
}

// --- Date & Time ---

// Words that confuse chrono but carry no real temporal meaning
const FILLER_PATTERN = /\b(by like|like|maybe|probably|around|roughly|approximately|ish)\b/gi;

// "night" after a non-temporal word is part of a title, not a time (e.g., "game night", "movie night")
const TITLE_NIGHT_PATTERN = /\b(\w+)\s+night\b/gi;

function cleanForChrono(text: string): string {
  let cleaned = text.replace(FILLER_PATTERN, '');

  // Remove "night" when it's clearly part of a compound noun (word + night)
  // but not when it's a standalone time reference
  cleaned = cleaned.replace(TITLE_NIGHT_PATTERN, (match, preceding) => {
    const temporal = ['to', 'on', 'this', 'next', 'last', 'every', 'at', 'the', 'by'];
    if (temporal.includes(preceding.toLowerCase())) return match;
    return preceding; // strip "night" from "game night", "movie night", etc.
  });

  return cleaned.replace(/\s{2,}/g, ' ').trim();
}

function parseDateTime(content: string): { date: Parsed; time: Parsed } {
  const now = new Date();
  const cleaned = cleanForChrono(content);

  // Handle midnight/noon explicitly — chrono can misparse these
  const hasMidnight = /\bmidnight\b/i.test(content);
  const hasNoon = /\bnoon\b/i.test(content);

  if (hasMidnight || hasNoon) {
    // Still use chrono to extract any date from the text
    const dateResults = chrono.parse(cleaned, now, { forwardDate: true });
    const dateResult = dateResults.find(r =>
      r.start.isCertain('day') || r.start.isCertain('month') || r.start.isCertain('weekday'),
    );

    const dateVal = dateResult ? dateResult.start.date() : (() => {
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      return tomorrow;
    })();

    return {
      date: { value: formatDate(dateVal), confident: !!dateResult },
      time: { value: hasMidnight ? '00:00' : '12:00', confident: true },
    };
  }

  const results = chrono.parse(cleaned, now, { forwardDate: true });

  if (results.length === 0) {
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    return {
      date: { value: formatDate(tomorrow), confident: false },
      time: { value: '18:00', confident: false },
    };
  }

  // Find the best date: prefer a result with a certain day/month
  const dateResult = results.find(r =>
    r.start.isCertain('day') || r.start.isCertain('month') || r.start.isCertain('weekday'),
  ) ?? results[0];

  const hasDate = dateResult.start.isCertain('day') || dateResult.start.isCertain('month') || dateResult.start.isCertain('weekday');

  // Find start time: prefer a result with a certain hour
  const timeResults = results.filter(r => r.start.isCertain('hour'));

  let timeStr: string;
  let hasTime = false;

  if (timeResults.length >= 2) {
    // Two separate time references — treat as a range (e.g., "6pm ... 10pm")
    const startR = timeResults[0].start;
    const endR = timeResults[1].start;
    const startTime = `${pad(startR.get('hour') ?? 0)}:${pad(startR.get('minute') ?? 0)}`;
    const endTime = `${pad(endR.get('hour') ?? 0)}:${pad(endR.get('minute') ?? 0)}`;
    timeStr = `${startTime}-${endTime}`;
    hasTime = true;
  } else if (timeResults.length === 1) {
    const r = timeResults[0];
    if (r.end && r.end.isCertain('hour')) {
      // Chrono found a range in a single result (e.g., "7pm-10pm")
      const startTime = `${pad(r.start.get('hour') ?? 0)}:${pad(r.start.get('minute') ?? 0)}`;
      const endTime = `${pad(r.end.get('hour') ?? 0)}:${pad(r.end.get('minute') ?? 0)}`;
      timeStr = `${startTime}-${endTime}`;
    } else {
      const s = r.start;
      timeStr = `${pad(s.get('hour') ?? 0)}:${pad(s.get('minute') ?? 0)}`;
    }
    hasTime = true;
  } else {
    timeStr = '18:00';
  }

  return {
    date: {
      value: formatDate(dateResult.start.date()),
      confident: hasDate,
    },
    time: {
      value: timeStr,
      confident: hasTime,
    },
  };
}

// --- Location ---

// Possessive location patterns: "my place", "my house", "mine", etc.
const POSSESSIVE_LOCATION_PATTERN = /\b(my|mine)\b/i;
const POSSESSIVE_LOCATION_NOUNS = /\b(place|house|building|apartment|apt|flat|condo|dorm|room|garage|basement|backyard|yard|roof|rooftop|studio|loft|cabin|cottage|pad|spot|lobby)\b/i;

/**
 * Given a location string found by compromise or regex, look backwards in the
 * original content for "and"/"or" + preceding words to capture compound locations
 * like "me and jerry's place" or "the bar and grill".
 */
function expandCompoundLocation(content: string, location: string): string {
  const locIndex = content.indexOf(location);
  if (locIndex <= 0) return location;

  // Look at the text before the found location
  const before = content.substring(0, locIndex).trimEnd();

  // Check for "X and/or " or "X & " immediately before
  const compoundMatch = before.match(
    /\b([\w']+)\s+(?:and|or|&)\s*$/i,
  );
  if (compoundMatch) {
    // Only grab the word(s) right before "and/or", plus the conjunction
    return (compoundMatch[0] + ' ' + location).trim();
  }

  return location;
}

// Words that signal the end of a location phrase (temporal + conversational)
// NOTE: "and"/"or" are intentionally excluded — they join compound locations ("bar and grill")
const LOCATION_BOUNDARY = /^(today|tomorrow|tonight|on|this|next|last|at|from|by|let|lmk|please|pls|if|so|but|just|also|we|i|everyone|dont|don't|can|will|should|would|could|monday|tuesday|wednesday|thursday|friday|saturday|sunday|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec|noon|midnight)$/i;

/**
 * Extract location from an "at ..." phrase by consuming words until
 * hitting a temporal boundary or time pattern.
 */
function extractAtLocation(content: string): string | null {
  // Find all "at" positions, skip those followed by a time
  const atPattern = /\bat\s+/gi;
  let atMatch;

  while ((atMatch = atPattern.exec(content)) !== null) {
    const afterAt = content.substring(atMatch.index + atMatch[0].length);

    // Skip if "at" is followed by a number (time pattern)
    if (/^\d/.test(afterAt)) continue;
    // Skip "at noon/midnight" — those are time references
    if (/^(noon|midnight)\b/i.test(afterAt)) continue;

    // Consume words until we hit a temporal boundary or time
    const words = afterAt.split(/\s+/);
    const locationWords: string[] = [];

    for (const word of words) {
      const cleanWord = word.replace(/[,.:;!?]+$/, '');

      // Stop at temporal boundaries
      if (LOCATION_BOUNDARY.test(cleanWord)) break;
      // Stop at time patterns (7pm, 8pm, 3:30, 3:30pm, etc.)
      if (/^\d{1,2}(?::?\d{2})?\s*(?:am|pm)$/i.test(cleanWord)) break;
      if (/^\d{1,2}:\d{2}$/.test(cleanWord)) break;
      // Stop at newlines (already split)
      if (!cleanWord) break;

      locationWords.push(word);
    }

    const candidate = locationWords.join(' ')
      .replace(/[,.:;!?]+$/, '')
      .trim();

    if (candidate.length >= 2) {
      return candidate;
    }
  }

  return null;
}

function parseLocation(content: string): Parsed {
  // First check explicit labels — these are unambiguous
  const labelMatch = content.match(/(?:location|where|place|venue)\s*:\s*(.+?)(?:\n|$)/i);
  if (labelMatch) {
    return { value: labelMatch[1].trim(), confident: true };
  }

  // "@ place" (but not @mentions)
  const atSymbolMatch = content.match(/@\s+([^@\n]{3,}?)(?:\n|$)/);
  if (atSymbolMatch && !atSymbolMatch[1].match(/^\d/)) {
    return { value: atSymbolMatch[1].trim(), confident: true };
  }

  // Check for possessive locations: "at my place", "at my house", "my building lobby"
  // Also catches "mine and alex's place" via extractAtLocation
  if (POSSESSIVE_LOCATION_PATTERN.test(content)) {
    // Try extractAtLocation first — it handles compound phrases like
    // "at mine and alex's place", "at my house" with proper boundary detection
    const atLoc = extractAtLocation(content);
    if (atLoc && POSSESSIVE_LOCATION_PATTERN.test(atLoc)) {
      return { value: atLoc, confident: true };
    }

    // Fallback: "my <noun> [noun]" not preceded by "at" (e.g., standalone "my building lobby")
    const myNounMatch = content.match(
      /\b(my\s+\w+(?:\s+\w+)?)\b/i,
    );
    if (myNounMatch && POSSESSIVE_LOCATION_NOUNS.test(myNounMatch[1])) {
      return { value: myNounMatch[1], confident: true };
    }

    // Bare "mine" as a location
    if (/\bmine\b/i.test(content)) {
      return { value: 'mine', confident: true };
    }
  }

  // Use compromise to find places, then expand compound locations
  const doc = nlp(content);
  const places = doc.places().out('array') as string[];
  if (places.length > 0) {
    const expanded = expandCompoundLocation(content, places[0]);
    return { value: expanded, confident: true };
  }

  // Fallback: extract location from "at ..." phrases
  const atLocation = extractAtLocation(content);
  if (atLocation) {
    return { value: atLocation, confident: true };
  }

  return { value: '', confident: false };
}

// --- Helpers ---

function capitalize(str: string): string {
  if (!str) return str;
  return str.charAt(0).toUpperCase() + str.slice(1);
}

function replacePossessives(location: string, displayName?: string): string {
  if (!location || !displayName) return location;
  let result = location
    .replace(/\bmy\b/gi, `${displayName}'s`)
    .replace(/\bmine\b/gi, `${displayName}'s`)
    .replace(/\bour\b/gi, `${displayName}'s`)
    .replace(/\bme\b/gi, displayName);

  // Fix double possessives: "Jordan's building's" → "Jordan's building"
  result = result.replace(/('s|'s)\s+(\w+)('s|'s)/gi, (_match, _p1, word, _p2) => `'s ${word}`);

  return result;
}

function formatDate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function pad(n: number): string {
  return n.toString().padStart(2, '0');
}

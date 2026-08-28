import { Message } from 'discord.js';

export interface ParsedEventDetails {
  title: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm or HH:mm-HH:mm (24h, start or start-end)
  location: string;
  description: string;
  confidence: {
    title: boolean;
    date: boolean;
    time: boolean;
    location: boolean;
  };
}

export interface PendingEvent {
  parsedDetails: ParsedEventDetails;
  emoji: string;
  timezone: string;
  locationType: 'address' | 'voice';
  voiceChannelId?: string;
  guildId: string;
  channelId: string;
  originalMessage: Message;
  detectionMessageId?: string;
  imageUrl?: string;
}

export interface TrackedEvent {
  id: number;
  guild_id: string;
  channel_id: string;
  message_id: string;
  thread_id: string;
  scheduled_event_id: string | null;
  rsvp_emoji: string;
  created_by: string;
  created_at: string;
  event_end: string | null;
}

export interface GuildConfig {
  guild_id: string;
  default_emoji: string;
  timezone: string;
}

export interface DeleteFlowInfo {
  eventTitle: string;
  eventContent: string;       // Message content or scheduled event description
  authorDisplay: string;      // Display name of the original event author
  messageUrl: string | null;  // null if message was deleted
  eventUrl: string | null;    // null if no scheduled event
}

export interface PendingDeletion {
  tracked: TrackedEvent;
  info: DeleteFlowInfo;
  detectionMessageId?: string; // Public cleanup prompt (from auto-detection)
}

export interface PendingDetection {
  guild_id: string;
  channel_id: string;
  detection_message_id: string;
  original_message_id: string;
  created_at: string;
}

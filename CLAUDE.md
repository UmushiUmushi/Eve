# Eve — Implementation Guide

This file contains implementation details and architectural decisions for Claude Code. User-facing documentation is in README.md.

## Project Structure

```
src/
├── index.ts              # Bot entry point, client setup, event registration
├── config/
│   ├── database.ts       # SQLite connection, queries, getters/setters for all config
│   ├── migrator.ts       # Migration runner (up/down, checksums, transactions)
│   ├── migrations/       # Numbered migration files
│   │   ├── index.ts      # Migration registry (imports + exports all migrations)
│   │   ├── 001_initial_schema.ts
│   │   └── 002_add_event_end.ts
│   └── timezones.ts      # 25 major timezone definitions (UTC-12 to UTC+12)
├── commands/
│   ├── eve-commands.ts   # Slash command definitions + handlers
│   └── context-menus.ts  # Context menu command definitions + handlers
├── listeners/
│   ├── cleanup.ts        # Orphan cleanup (messageDelete + scheduledEventDelete)
│   ├── detection.ts      # Message listener (detects event posts, shows public prompt)
│   ├── event-creation.ts # Button/modal/select handlers for event setup
│   ├── reaction.ts       # Reaction listener (auto-add to thread)
│   └── setup.ts          # /eve setup wizard
├── services/
│   ├── event-service.ts  # Core logic: create thread + scheduled event + link them
│   └── pruning.ts        # Periodic pruning of expired tracked events
├── parsers/
│   ├── event-parser.ts   # Event parser using chrono-node + compromise
│   └── __tests__/        # Parser tests
├── utils/
│   └── emoji.ts          # Emoji validation (unicode, custom, accessibility checks)
└── types/
    └── index.ts          # Shared TypeScript interfaces
```

## Database Schema (SQLite)

```sql
CREATE TABLE migrations (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  checksum TEXT NOT NULL,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE guild_config (
  guild_id TEXT PRIMARY KEY,
  default_emoji TEXT NOT NULL DEFAULT '🎟️',
  timezone TEXT NOT NULL DEFAULT 'America/Vancouver'
);

CREATE TABLE watched_channels (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, channel_id)
);

CREATE TABLE trigger_roles (
  guild_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, role_id)
);

CREATE TABLE tracked_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  message_id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  scheduled_event_id TEXT,
  rsvp_emoji TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  event_end TEXT
);

CREATE TABLE pending_detections (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  detection_message_id TEXT NOT NULL,
  original_message_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (detection_message_id)
);
```

Use WAL journal mode. Schema is managed via migrations (`src/config/migrations/`), run automatically on startup. Never edit an already-applied migration — add a new one instead.

## Event Parser

The parser (`src/parsers/event-parser.ts`) uses **chrono-node** for date/time extraction and **compromise** for NLP-based title and location extraction. It does NOT use hand-rolled regex for date/time parsing.

**How it works:**

- **Title:** First line stripped of mentions/URLs, then compromise extracts noun phrases. Candidates are filtered to remove date/time references, pronouns, and location phrases. Longest remaining candidate wins. Falls back to the full first line, then `"Event"`.
- **Date/Time:** chrono-node parses the message with `forwardDate: true`. Input is pre-cleaned to remove filler words ("like", "maybe", "around") and title-compound "night" (e.g., "game night"). Special handling for "midnight"/"noon". Supports time ranges from either chrono range results or two separate time references.
- **Location:** Checked in priority order: explicit labels (`location:`, `where:`), `@ place`, possessive patterns (`my place`, `mine and alex's place`), compromise `.places()`, then fallback `at ...` phrase extraction with boundary detection. Possessive pronouns are replaced with the poster's display name.

**Parser interface:**
```typescript
interface ParsedEventDetails {
  title: string;
  date: string;       // YYYY-MM-DD
  time: string;       // HH:mm or HH:mm-HH:mm (24h)
  location: string;
  description: string;
  confidence: {
    title: boolean;    // false = fell back to default
    date: boolean;     // false = defaulted to tomorrow
    time: boolean;     // false = defaulted to 18:00
    location: boolean; // false = no location found
  };
}
```

## Context Menu Commands

Context menu commands live in `src/commands/context-menus.ts`. Each command has a builder and a handler, both exported.

| Command | Type | Description |
|---|---|---|
| Create Event | Message | Right-click a message → Apps → Create Event. Parses the message and opens the ephemeral event preview directly. |
| Delete Event | Message | Right-click a tracked event message → Apps → Delete Event. Deletes the message, thread, and scheduled event, then removes the DB row. Requires ManageEvents permission. |

Context menu events bypass auto-detection entirely — no public detection message, no cleanup timeout, no `pending_detections` DB entry. The `PendingEvent.detectionMessageId` is `undefined` for these, and the confirm/cancel flows skip detection message updates when it's absent.

New context menu commands should follow the same pattern: add a builder + handler to `context-menus.ts`, register the builder in `index.ts` `registerCommands()`, and wire the interaction in the `InteractionCreate` handler.

## Core Flow: Two-Step Ephemeral Pattern

Since the trigger is a regular message (not a slash command), the bot can't reply ephemerally. The workaround: post a minimal public message with a button. Clicking that button is a real Discord interaction, which unlocks ephemeral responses for everything after.

### 1. Event Detection (public)

When a message in a watched channel mentions the trigger role:
- Parse the message in background (so results are ready)
- Extract first image from message (attachment by content type > embed image > embed thumbnail)
- Reply with: "Event detected!" + [Set Up Event] + [Dismiss] buttons
- Auto-delete after 24 hours if no button is clicked (setTimeout + DB cleanup on restart)
- Permission check: only original author + ManageGuild users can click

### 2. Setup Flow (ephemeral)

Clicking "Set Up Event" shows an ephemeral preview using Components v2 Sections:
- **Top section:** Title, Date, Time, Timezone (with confidence indicators). Right accessory: image thumbnail or "Add Picture" button
- **Bottom section:** Location, RSVP emoji. Right accessory: "Change Picture" button when image exists
- Location type select: Address (text) or Voice Channel (channel select)
- Buttons: Confirm, Edit Details, Cancel

### 3. Edit Flow

Modal with: Title, Date (YYYY-MM-DD), Time (HH:mm or HH:mm-HH:mm), Location (address mode only). Timezone uses the select menu, not the modal. Max 5 modal inputs.

### 4. Confirm Flow

1. Create thread on original message, named `🗓️ {title}` (auto-archive: 24h)
2. Create Discord Scheduled Event (name, description with original content + relative timestamp, start/end times in UTC, cover image, voice/external entity type)
3. Post scheduled event link in thread
4. React to original message with RSVP emoji
5. Save to DB for reaction tracking
6. Update public message to: "Event created: 🗓️ {title}"
7. Update ephemeral message with thread link

If scheduled event creation fails, continue with thread only (graceful degradation).

### 5. Reaction Tracking

On `messageReactionAdd`: if RSVP emoji on tracked message, auto-add user to thread. Ignore bots.

### 6. Event Lifecycle Cleanup

Three mechanisms keep the `tracked_events` table clean:

- **Delete Event context menu:** Manual cleanup. Deletes message + thread + scheduled event + DB row.
- **Orphan cleanup:** Listens for `messageDelete` and `guildScheduledEventDelete`. When one fires, checks if the other resource is also gone. If both are deleted, removes the DB row. If only the scheduled event is deleted, clears `scheduled_event_id` but keeps the row (thread/message still exist).
- **Periodic pruning:** Runs every 6 hours. Removes `tracked_events` rows where `event_end` is more than 7 days in the past.

## Custom ID Conventions

All custom IDs use the pattern `eve_{action}_{originalMessageId}`:

- `eve_setup_{msgId}` — public setup button
- `eve_dismiss_{msgId}` — public dismiss button
- `eve_confirm_{msgId}`, `eve_edit_{msgId}`, `eve_cancel_{msgId}` — ephemeral action buttons
- `eve_loctype_address_{msgId}`, `eve_loctype_voice_{msgId}` — location type toggle
- `eve_tz_{msgId}` — timezone select
- `eve_voicech_{msgId}` — voice channel select
- `eve_modal_{msgId}` — edit modal
- `eve_picture_{msgId}` — picture button
- `eve_picmodal_{msgId}` — picture upload modal

## Setup Wizard Custom IDs

- `eve_setup_channels` — channel select menu
- `eve_setup_role` — role select menu
- `eve_setup_timezone` — timezone string select
- `eve_setup_confirm` — confirm button

Emoji is NOT editable in the setup wizard. It displays the current emoji and directs to `/eve emoji set`.

## Key Implementation Details

- **Pending events in memory:** `Map<string, PendingEvent>` keyed by original message ID. Don't survive restarts.
- **Detection cleanup:** Stored in `pending_detections` table. On startup, delete any older than 24h from Discord + DB. New detections get a setTimeout for 24h.
- **RSVP emoji:** Read-only during event creation. Always uses server default from `/eve emoji set`.
- **Per-event timezone:** Preview includes timezone select pre-filled with server default. Can override per-event without changing server setting.
- **Location types:** Address = entity type `External`. Voice = entity type `Voice` linked to channel ID.
- **Image handling:** Auto-detected from original message. Stored as `imageUrl` on PendingEvent. Fetched as Buffer at creation time for scheduled event `image` option. Fetch failure is non-fatal.
- **Emoji validation:** `src/utils/emoji.ts` — Unicode always valid; custom `<:name:id>` checked for bot access; non-emoji text rejected; external server emojis warn but allow.
- **Timezones:** Fixed list of 25 IANA timezones in `src/config/timezones.ts`. Validated with `Intl.DateTimeFormat`. Convert to UTC for Discord API.
- **Gateway intents:** Guilds, GuildMessages, MessageContent (privileged), GuildMessageReactions, GuildScheduledEvents. Partials: Message, Channel, Reaction.

## Migration System

Migrations live in `src/config/migrations/`. Each file exports a `Migration` object with `id`, `name`, `up()`, and `down()`.

**Adding a new migration:**
1. Create `src/config/migrations/NNN_description.ts` with `up()` and `down()` functions
2. Import and add it to the `migrations` array in `src/config/migrations/index.ts`
3. The runner applies pending migrations on startup, in order, each wrapped in a transaction

**Rules:**
- Never edit an already-applied migration — the checksum check will throw on startup
- Never delete a migration — the runner checks that all previously-applied migrations still exist in code
- `down()` must be the exact inverse of `up()` — it's used for rollback via `rollbackMigration()`

# Eve — Implementation Guide

This file contains implementation details and architectural decisions for Claude Code. User-facing documentation is in README.md.

## Project Structure

Organized by feature. The `events/` folder follows the lifecycle top-to-bottom: detect → preview → create → rsvp → delete.

```
src/
├── index.ts              # Bot entry point, client setup, event wiring, startup, shutdown
├── types.ts              # Shared TypeScript interfaces (PendingEvent, ParsedEventDetails, DeleteFlowInfo, PendingDeletion, etc.)
│
├── database/
│   ├── connection.ts     # SQLite connection + WAL setup, closeDatabase()
│   ├── queries.ts        # All getters/setters for guild config, channels, events, detections
│   ├── migrator.ts       # Migration runner (up/down, checksums, transactions)
│   └── migrations/
│       ├── index.ts      # Migration registry (imports + exports all migrations)
│       ├── 001_initial_schema.ts
│       ├── 002_add_event_end.ts
│       ├── 003_add_guild_language.ts
│       └── 004_remove_guild_language.ts
│
├── commands/
│   ├── general.ts        # /eve slash command definitions + handlers (channel, role, emoji, timezone, status)
│   ├── setup.ts          # /eve setup wizard (state, select/confirm handlers, UI builders)
│   └── context-menus.ts  # Create Event + Delete Event context menu definitions + handlers
│
├── events/               # Core event lifecycle, in order
│   ├── state.ts          # Shared in-memory state: pendingEvents, pendingDeletions, cleanupTimeouts, startDeleteFlow
│   ├── detect.ts         # All message detection: create (trigger role mention), delete (tracked message deleted), cleanup timeouts
│   ├── preview.ts        # Ephemeral preview UI + all pre-confirm interaction handlers (setup, edit, confirm, cancel, picture, location type)
│   ├── create.ts         # Final creation: scheduled event → thread → DB insert + RSVP reaction (fails entirely if event or thread fails)
│   ├── rsvp.ts           # RSVP tracking: emoji reactions + scheduled event "Interested" → auto-add user to thread
│   └── delete.ts         # Delete flow: modal builder, modal submit, cleanup/dismiss button handlers, scheduled event + thread orphan cleanup
│
├── parser/
│   ├── event-parser.ts   # Async event parser — thin wrapper that calls the NLP sidecar service
│   ├── nlp-client.ts     # Typed fetch wrapper for the Python NLP sidecar (configurable via NLP_SERVICE_URL env var)
│   └── __tests__/
│       └── event-parser.test.ts
│
└── util/
    ├── errors.ts         # Unified error handler: typed error classes + user-facing error formatting
    ├── emoji.ts          # Emoji validation (unicode, custom, accessibility checks)
    ├── timezones.ts      # 25 major IANA timezone definitions (UTC-12 to UTC+12)
    └── pruning.ts        # Periodic pruning of expired tracked events (every 6h, 7-day threshold)

nlp-service/              # Python FastAPI sidecar for NLP parsing (spaCy + parsedatetime)
├── main.py               # FastAPI app: POST /parse, GET /health
├── requirements.txt      # Python dependencies
├── Dockerfile            # python:3.12-slim, spaCy model downloaded at build time
└── test_main.py          # pytest tests for NER, date/time, disambiguation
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

Use WAL journal mode. Schema is managed via migrations (`src/database/migrations/`), run automatically on startup. Never edit an already-applied migration — add a new one instead.

## Event Parser

The parser (`src/parser/event-parser.ts`) is an async wrapper that delegates all NLP work to a Python sidecar service (`nlp-service/`). The sidecar uses **spaCy** for NER and dependency parsing (title/location extraction) and **parsedatetime** for structured date/time resolution.

**Architecture:** The Node bot calls `POST /parse` on the sidecar via HTTP (`src/parser/nlp-client.ts`). The sidecar URL is configured via `NLP_SERVICE_URL` env var (default `http://eve-nlp:24000`). The sidecar must be running for event parsing to work.

**How the sidecar works:**

- **Title:** spaCy dependency parser identifies root/subject noun chunks from the first line. Chunks overlapping location, date, or time entities are excluded. Longest remaining candidate wins. Falls back to the cleaned first line, then `"Event"`.
- **Location:** Priority order: explicit labels (`location:`, `where:`), `@ place`, spaCy NER entities (`GPE`/`LOC`/`FAC`), dependency parsing (prepositional objects of locative prepositions), possessive patterns. Possessive pronouns are replaced with the poster's display name.
- **Date/Time:** spaCy NER detects `DATE`/`TIME` entity spans (TIME entities are kept only when structurally positioned as temporal modifiers — digit-bearing, PP-pobj like `"at midnight"`, or `npadvmod` like `"tonight"`). Date and time are resolved jointly by concatenating all DATE+TIME entity text and passing it to `parsedatetime` in one call, so `"tonight at 6pm"` resolves coherently (6pm wins, date = today). Range detection runs off **digit-anchored atoms** in the TIME bucket: two atoms → first..last range, which covers `"7pm-8pm"`, `"7pm to 8pm"`, `"6pm ... until 10pm"`, `"10:00-22:00"` without any connective word list. Handles noon/midnight, relative dates, named days.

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
    date: boolean;     // false = no DATE/TIME entity resolved → defaulted to tomorrow
    time: boolean;     // false = no time atom and no time from joint parse → defaulted to 18:00
    location: boolean; // false = no location found
  };
}
```

## Context Menu Commands

Context menu commands live in `src/commands/context-menus.ts`. Each command has a builder and a handler, both exported.

| Command | Type | Description |
|---|---|---|
| Create Event | Message | Right-click a message → Apps → Create Event. Parses the message and opens the ephemeral event preview directly. |
| Delete Event | Message | Right-click a tracked event message → Apps → Delete Event. Opens a modal with a "delete thread" checkbox, then deletes the scheduled event + optionally the thread + DB row. Requires ManageEvents permission. |

**Create Event** context menus bypass auto-detection entirely — no public detection message, no cleanup timeout, no `pending_detections` DB entry. The `PendingEvent.detectionMessageId` is `undefined` for these. Also rejects messages that already have a tracked event in the database.

**Delete Event** context menus use a modal-based flow (see "Delete Flow" below). The handler in `context-menus.ts` stores a `PendingDeletion` via `startDeleteFlow()` and shows the delete modal. The actual deletion logic lives in `events/delete.ts`.

New context menu commands should follow the same pattern: add a builder + handler to `context-menus.ts`, register the builder in `index.ts` `registerCommands()`, and wire the interaction in the `InteractionCreate` handler.

## Core Flow: Two-Step Ephemeral Pattern

Since the trigger is a regular message (not a slash command), the bot can't reply ephemerally. The workaround: post a minimal public message with a button. Clicking that button is a real Discord interaction, which unlocks ephemeral responses for everything after.

The flow maps directly to files in `events/`:

### 1. Detection → `events/detect.ts`

When a message in a watched channel mentions the trigger role:
- Skip if message already has a tracked event in DB
- Parse the message in background (so results are ready)
- Extract first image from message (attachment by content type > embed image > embed thumbnail)
- Store pending event in `events/state.ts` `pendingEvents` Map
- Reply with: "Event detected — @author and mods can set this up" + [Set Up Event] + [Dismiss] buttons (pings the message author)
- Auto-delete after 24 hours if no button is clicked (setTimeout + DB cleanup on restart)
- Permission check: only original author + ManageGuild users can click

### 2. Preview & Edit → `events/preview.ts`

Clicking "Set Up Event" **deletes the detection message immediately** and shows an ephemeral preview using Components v2 Sections:
- **Top section:** Title, Date, Time, Timezone (with confidence indicators). Right accessory: image thumbnail or "Add Picture" button
- **Bottom section:** Location, RSVP emoji. Right accessory: "Change Picture" button when image exists
- Location type select: Address (text) or Voice Channel (channel select)
- Buttons: Confirm, Edit Details, Cancel

Edit modal contains: Title, Date (YYYY-MM-DD), Time (HH:mm or HH:mm-HH:mm), Location (address mode only). Timezone uses the select menu, not the modal. Max 5 modal inputs.

### 3. Create → `events/create.ts`

On confirm (execution order: event → thread → rest):
1. Validate: reject if message already has a tracked event
2. Create Discord Scheduled Event (name, description with original content + relative timestamp, start/end times in UTC, cover image, voice/external entity type) — **if this fails, the entire flow fails** with error detail shown to user
3. Create thread on original message, named `🗓️ {title}` (auto-archive: 24h) — **if this fails, the entire flow fails**
4. Post scheduled event link in thread
5. React to original message with RSVP emoji (non-critical, failure added to warnings)
6. Save to DB for reaction tracking
7. Retroactive RSVP: fetch existing reactions matching the RSVP emoji on the original message and add those users to the thread (non-critical)
8. Update ephemeral message with thread link (and any warnings)

No public confirmation message — completion is ephemeral only. All errors use the unified error handler (`util/errors.ts`) with actual error detail surfaced to the user.

### 4. RSVP Tracking → `events/rsvp.ts`

Two sources of RSVP:

- **Emoji reactions** (`messageReactionAdd`): if RSVP emoji on tracked message, auto-add user to thread. Ignore bots.
- **Scheduled event interest** (`guildScheduledEventUserAdd`): when a user clicks "Interested" on a Discord Scheduled Event linked to a tracked event, auto-add them to the thread. Looks up the tracked event via `scheduled_event_id`.

### 5. Delete Flow → `events/detect.ts` (detection) + `events/delete.ts` (modal/actions)

Detection lives in `detect.ts`; the deletion modal and action handlers live in `delete.ts`. Both share state via `events/state.ts` (`pendingDeletions` Map, `startDeleteFlow()`).

Both manual and auto-detected deletion use a 5-row modal:

1. **Event content** — Label(title) + Description(event content) — display only, no input
2. **Message link** — Label + Description(URL or "Message was deleted") — display only
3. **Event link** — Label + Description(URL or "None") — display only
4. **Thread checkbox** — Label("Also delete the event thread?") + Checkbox (opt-in, default off)
5. **Confirmation** — Label("⚠️ Confirm Permanent Deletion") + Checkbox (must check to proceed)

Thread deletion is opt-in. On confirm: scheduled event deleted, original message deleted, DB tracking removed. Results shown with actual error detail for any failed steps.

**Context menu (manual):** Right-click → Apps → Delete Event → modal. Event info populated from the message content + thread name. Handled by `handleDeleteEventContextMenu` (`context-menus.ts`) which gathers info, calls `startDeleteFlow()` (`state.ts`) + `buildDeleteModal()` (`delete.ts`), then `handleDeleteModal()` (`delete.ts`) on submit.

**Auto-detection (message deleted):** `handleMessageDelete` in `detect.ts`. When a tracked event message is deleted, checks if the scheduled event still exists. If it does, posts a public cleanup prompt (no user ping — Discord doesn't expose who deleted) and calls `startDeleteFlow()` with event info from the scheduled event. Clicking "Clean Up" **deletes the cleanup prompt immediately**, then opens the delete modal (`delete.ts`). "Dismiss" simply dismisses the prompt — no deletion logic runs. The prompt auto-deletes after 24 hours via `scheduleCleanup()` and is stored in `pending_detections` for restart recovery.

**Orphan shortcut:** If the scheduled event is already gone (`scheduled_event_id` is null or fetch fails) when the message is deleted, there's nothing meaningful to show the user — `detect.ts` silently removes the DB row.

### 6. Orphan Cleanup → `events/delete.ts` + `events/detect.ts` + `util/pruning.ts`

Four mechanisms keep the `tracked_events` table clean:

- **Delete flow** (see above): Manual or auto-detected deletion with user confirmation via modal.
- **Orphan cleanup:** Message deleted + no scheduled event → silent removal in `detect.ts`. Scheduled event deleted externally → `handleScheduledEventDelete` in `delete.ts` checks if the message still exists; if yes, clears `scheduled_event_id`; if both gone, removes the row. Thread deleted externally → `handleThreadDelete` in `delete.ts` removes the tracked event row entirely.
- **Periodic pruning** (`util/pruning.ts`): Runs every 6 hours. Removes `tracked_events` rows where `event_end` is more than 7 days in the past.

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
- `eve_delmodal_{msgId}` — delete confirmation modal
- `eve_delcleanup_{msgId}` — public "Clean Up" button (auto-detection)
- `eve_deldismiss_{msgId}` — public "Dismiss" button (auto-detection)

## Setup Wizard Custom IDs

- `eve_setup_channels` — channel select menu
- `eve_setup_role` — role select menu
- `eve_setup_timezone` — timezone string select
- `eve_setup_confirm` — confirm button

Emoji is NOT editable in the setup wizard. It displays the current emoji and directs to `/eve emoji set`.

## Key Implementation Details

- **Unified error handler:** `src/util/errors.ts` — Typed error classes (`AlreadyTrackedError`, `EventCreationError`, `ThreadExistsError`, `ThreadCreationError`, `EventExpiredError`, `DeleteFlowExpiredError`, `CleanupPromptExpiredError`) + `handleInteractionError()` that maps errors to user-facing messages with actual error detail. Also `formatCreateResult()` and `formatDeleteResult()` for success messages with warnings.
- **Pending events in memory:** `Map<string, PendingEvent>` in `events/state.ts`, keyed by original message ID. Don't survive restarts. Cleared on every terminal path: confirm (success or error), cancel, dismiss.
- **Pending deletions in memory:** `Map<string, PendingDeletion>` in `events/state.ts`, keyed by tracked event message ID. Don't survive restarts. Cleared on modal submit or dismiss.
- **Detection message lifecycle:** Detection messages are deleted as soon as the user interacts (clicks "Set Up Event" or "Clean Up"). The ephemeral flow continues independently. No public confirmation message on creation — completion is ephemeral only.
- **Detection cleanup:** Stored in `pending_detections` table (shared by create and delete flow detection messages). On startup, delete any older than 24h from Discord + DB. New detections get a setTimeout for 24h via shared `scheduleCleanup()` / `cancelCleanup()` in `detect.ts`.
- **RSVP emoji:** Read-only during event creation. Always uses server default from `/eve emoji set`.
- **Per-event timezone:** Preview includes timezone select pre-filled with server default. Can override per-event without changing server setting.
- **Location types:** Address = entity type `External`. Voice = entity type `Voice` linked to channel ID.
- **Image handling:** Auto-detected from original message. Stored as `imageUrl` on PendingEvent. Fetched as Buffer at creation time for scheduled event `image` option. Fetch failure is non-fatal.
- **Emoji validation:** `src/util/emoji.ts` — Unicode always valid; custom `<:name:id>` checked for bot access; non-emoji text rejected; external server emojis warn but allow.
- **Timezones:** Fixed list of 25 IANA timezones in `src/util/timezones.ts`. Validated with `Intl.DateTimeFormat`. Convert to UTC for Discord API.
- **NLP sidecar:** Python FastAPI service in `nlp-service/`. Runs as a separate Docker container (`eve-nlp`). Required for event parsing. URL configured via `NLP_SERVICE_URL` env var. Port default `24000`.
- **Gateway intents:** Guilds, GuildMessages, MessageContent (privileged), GuildMessageReactions, GuildScheduledEvents. Partials: Message, Channel, Reaction.

## Migration System

Migrations live in `src/database/migrations/`. Each file exports a `Migration` object with `id`, `name`, `up()`, and `down()`.

**Adding a new migration:**
1. Create `src/database/migrations/NNN_description.ts` with `up()` and `down()` functions
2. Import and add it to the `migrations` array in `src/database/migrations/index.ts`
3. The runner applies pending migrations on startup, in order, each wrapped in a transaction

**Rules:**
- Never edit an already-applied migration — the checksum check will throw on startup
- Never delete a migration — the runner checks that all previously-applied migrations still exist in code
- `down()` must be the exact inverse of `up()` — it's used for rollback via `rollbackMigration()`

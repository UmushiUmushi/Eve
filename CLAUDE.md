# Eve — Implementation Guide

This file contains implementation details and architectural decisions for Claude Code. User-facing documentation is in README.md.

## Project Structure

Organized by feature. The `events/` folder follows the lifecycle top-to-bottom: detect → preview → create → rsvp → delete.

```
src/
├── index.ts              # Bot entry point: env checks, DB init, client setup, event wiring, shutdown
├── interactions.ts       # Custom-id routing table (exact ids before prefixes) + top-level error handling
├── health-check.ts       # Container HEALTHCHECK entrypoint — reads the heartbeat, exits 0/1
├── types.ts              # Shared interfaces (PendingEvent, ParsedEventDetails, TrackedEvent, ...)
│
├── database/
│   ├── connection.ts     # SQLite connection, pragmas, EVE_DB_PATH, initDatabase/resetDatabase
│   ├── queries.ts        # All getters/setters for guild config, channels, events, detections
│   ├── migrator.ts       # Migration runner — SQL strings, checksums, transactions, rollback, status
│   ├── cli.ts            # npm run db:status | db:migrate | db:rollback
│   └── migrations/
│       ├── index.ts      # Migration registry
│       └── 001_initial_schema.ts
│
├── commands/
│   ├── general.ts        # /eve slash command definitions + handlers
│   ├── setup.ts          # /eve setup wizard
│   └── context-menus.ts  # Create Event + Delete Event context menus
│
├── events/               # Core event lifecycle, in order
│   ├── state.ts          # Shared in-memory state: pendingEvents, pendingDeletions, cleanupTimeouts
│   ├── detect.ts         # Message detection (create) + tracked-message-deleted detection + cleanup timers
│   ├── preview-ui.ts     # Preview payload, detection buttons, edit modal, picture modal
│   ├── preview.ts        # Pre-confirm interaction handlers (setup, edit, confirm, cancel, picture)
│   ├── validators.ts     # Date/time field validation + future-event check
│   ├── timing.ts         # Pure time maths: parseTimeRange, toUTC, computeEventWindow
│   ├── create.ts         # Final creation: event → thread → DB insert → non-critical extras
│   ├── rsvp.ts           # RSVP tracking: reactions + scheduled event "Interested"
│   └── delete.ts         # Delete flow: cleanup buttons, modal, handlers, orphan cleanup
│
├── parser/
│   ├── event-parser.ts   # Async wrapper over the NLP sidecar
│   └── nlp-client.ts     # Typed fetch wrapper + checkNlpService() boot preflight
│
└── util/
    ├── log.ts            # pino logger, contextLogger(), correlationId()
    ├── health.ts         # Heartbeat file written while the gateway is connected
    ├── discord.ts        # Shared helpers: EPHEMERAL, resolveDisplayName, extractImageUrl, canManageEvent
    ├── errors.ts         # Typed error classes + user-facing formatting with correlation ids
    ├── emoji.ts          # Emoji validation
    ├── timezones.ts      # 25 IANA timezones + DEFAULT_TIMEZONE
    └── pruning.ts        # Periodic pruning of expired tracked events

Tests live in `__tests__/` beside the code they cover.

nlp-service/              # Python FastAPI sidecar (spaCy + parsedatetime)
├── main.py               # POST /parse, GET /health, POST /debug (only when EVE_DEBUG is set)
├── requirements.txt      # Fully pinned runtime dependencies
├── requirements-dev.txt  # Test-only extras
├── pytest.ini
├── Dockerfile            # python:3.12-slim, non-root, curl-free health check
└── test_main.py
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
  message_id TEXT NOT NULL UNIQUE,   -- the code assumes one event per message
  thread_id TEXT NOT NULL,
  scheduled_event_id TEXT,
  rsvp_emoji TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  event_end TEXT
);

CREATE INDEX idx_tracked_thread    ON tracked_events(thread_id);
CREATE INDEX idx_tracked_scheduled ON tracked_events(scheduled_event_id);
CREATE INDEX idx_tracked_guild     ON tracked_events(guild_id);
CREATE INDEX idx_pending_created   ON pending_detections(created_at);

CREATE TABLE pending_detections (
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL,
  detection_message_id TEXT NOT NULL,
  original_message_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (detection_message_id)
);
```

Pragmas: WAL journal mode, `foreign_keys = ON`, `busy_timeout = 5000`.

The schema default timezone must always be a value present in `TIMEZONES`
(`src/util/timezones.ts`) — otherwise `/eve status` renders a raw IANA string and
the timezone select opens with nothing pre-selected. A test enforces this.

Schema is managed via migrations (`src/database/migrations/`), applied by
`initDatabase()` in `index.ts` **before** `client.login()`. Never edit an
already-applied migration — add a new one instead.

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

Before creating anything, `handleConfirm` runs `validateEventTiming` so an event
in the past is rejected with a readable sentence rather than a raw Discord 400.

On confirm (execution order — the DB insert is deliberately early):
1. Validate: reject if message already has a tracked event
2. Compute start/end via `computeEventWindow` (handles overnight ranges and the +2h default)
3. Fetch the cover image (non-critical)
4. Create Discord Scheduled Event — **if this fails, the entire flow fails**
5. Create thread on original message, named `🗓️ {title}` (auto-archive: 24h) — **if this fails, the entire flow fails**
6. **Save to DB.** This runs as soon as both durable Discord objects exist. It
   used to run at step 7 of 8; every cleanup path keys off this row, so a crash
   between thread creation and the insert left a live scheduled event and thread
   that nothing could reconcile.
7. Update the scheduled event description with the thread link (non-critical)
8. Post scheduled event link in thread (non-critical)
9. React to original message with RSVP emoji (non-critical)
10. Retroactive RSVP: add users who already reacted (non-critical)
11. Update ephemeral message with thread link (and any warnings)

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

- **Unified error handler:** `src/util/errors.ts` — Typed error classes (`AlreadyTrackedError`, `EventCreationError`, `ThreadExistsError`, `ThreadCreationError`, `EventExpiredError`, `DeleteFlowExpiredError`, `CleanupPromptExpiredError`) + `handleInteractionError()`. Typed `EveError` text is shown to users verbatim; anything else is logged against a `correlationId()` and the user sees only that reference. Also `formatCreateResult()` and `formatDeleteResult()`.
- **Ephemeral replies:** use `EPHEMERAL` from `util/discord.ts` (`{ flags: MessageFlags.Ephemeral }`). The `ephemeral: true` boolean is deprecated in this discord.js version.
- **Shared helpers:** `util/discord.ts` holds `resolveDisplayName`, `extractImageUrl` and `canManageEvent`, each of which was previously duplicated across two or three call sites.
- **Interaction routing:** one ordered table in `src/interactions.ts`. Exact ids are matched before prefixes — `eve_setup_confirm` is a wizard button and must not fall through to the `eve_setup_` detection handler. There is a regression test for this.
- **Pending events in memory:** `Map<string, PendingEvent>` in `events/state.ts`, keyed by original message ID. Don't survive restarts. Cleared on every terminal path: confirm (success or error), cancel, dismiss.
- **Pending deletions in memory:** `Map<string, PendingDeletion>` in `events/state.ts`, keyed by tracked event message ID. Don't survive restarts. Cleared on modal submit or dismiss.
- **Detection message lifecycle:** Detection messages are deleted as soon as the user interacts (clicks "Set Up Event" or "Clean Up"). The ephemeral flow continues independently. No public confirmation message on creation — completion is ephemeral only.
- **Detection cleanup:** Stored in `pending_detections` table (shared by create and delete flow detection messages). On startup, delete any older than 24h from Discord + DB. New detections get a setTimeout for 24h via shared `scheduleCleanup()` / `cancelCleanup()` in `detect.ts`.
- **RSVP emoji:** Read-only during event creation. Always uses server default from `/eve emoji set`.
- **Per-event timezone:** Preview includes timezone select pre-filled with server default. Can override per-event without changing server setting.
- **Location types:** Address = entity type `External`. Voice = entity type `Voice` linked to channel ID.
- **Image handling:** Auto-detected from original message. Stored as `imageUrl` on PendingEvent. Fetched as Buffer at creation time for scheduled event `image` option. Fetch failure is non-fatal.
- **Emoji validation:** `src/util/emoji.ts` — Unicode always valid; custom `<:name:id>` checked for bot access; non-emoji text rejected; external server emojis warn but allow.
- **Timezones:** Fixed list of 25 IANA timezones in `src/util/timezones.ts`, plus `DEFAULT_TIMEZONE`, which must be one of them. Conversion to UTC lives in `events/timing.ts` (`toUTC`), which corrects for the zone offset in two passes so DST boundaries resolve correctly.
- **NLP sidecar:** Python FastAPI service in `nlp-service/`. Runs as a separate Docker container (`eve-nlp`). Required for event parsing. URL configured via `NLP_SERVICE_URL` env var (read per call, not at import). Port default `24000`. `checkNlpService()` runs a reachability preflight at boot and logs loudly if it fails, because the 2s request timeout otherwise makes a misconfiguration look like detection silently doing nothing.
- **Gateway intents:** Guilds, GuildMessages, MessageContent (privileged), GuildMessageReactions, GuildScheduledEvents. Partials: Message, Channel, Reaction.

## Migration System

Migrations live in `src/database/migrations/`. Each exports a `Migration` with
`id`, `name`, and `up` / `down` as **plain SQL strings**.

```ts
const migration: Migration = {
  id: 2,
  name: 'add_something',
  up: `ALTER TABLE tracked_events ADD COLUMN something TEXT;`,
  down: `ALTER TABLE tracked_events DROP COLUMN something;`,
};
```

**Why SQL strings and not functions:** checksums are derived from the `up`
string. An earlier version hashed `fn.toString()`, which differs between `tsx`
(TypeScript source) and `node dist/` (tsc output — re-indented, type-stripped).
A database migrated in development then refused to start in the container, and
because the connection opened lazily inside `ClientReady`, the failure appeared
as an unhandled rejection on an already-online bot. SQL strings hash identically
in both runtimes and survive reformatting.

**Adding a migration:**
1. Create `src/database/migrations/NNN_description.ts`
2. Add it to the `migrations` array in `migrations/index.ts`
3. Verify with `npm run db:status`

**Rules:**
- Never edit an applied migration — the checksum check throws on startup
- Never delete a migration — the runner verifies every applied migration still exists
- `down` must be the exact inverse of `up`

**Commands:** `npm run db:status`, `db:migrate`, `db:rollback`.

## Logging

`src/util/log.ts` wraps pino. JSON to stdout, `LOG_LEVEL` configurable, silent
under test, bot token redacted.

Handlers derive a child logger carrying Discord context:

```ts
const log = contextLogger({ guildId, channelId, userId, messageId });
log.warn({ err }, 'Failed to add user to thread');
```

Rules of thumb:
- Never swallow an error silently. If the control flow genuinely should continue,
  keep it but log at `debug` (expected — "message already deleted") or `warn`
  (unexpected but non-fatal).
- Never put a raw internal error message in a Discord reply. `handleInteractionError`
  shows typed `EveError` text verbatim, and for anything else logs the detail
  against a `correlationId()` and shows the user only that reference.
- Never log message content. Guild/channel/user/message IDs only.

## Health Checks

`src/util/health.ts` writes `data/heartbeat.json` every 15s while the gateway is
connected. `src/health-check.ts` is the container `HEALTHCHECK` entrypoint: it
exits non-zero unless the heartbeat is under 45s old **and** reports `ready`.

This replaced `node -e "process.exit(0)"`, which could never fail — meaning a
container that never reached Discord reported healthy and could displace a
working one during a rolling restart.

## Testing

- `npm test` — Vitest. `npm run test:coverage` enforces thresholds.
- `cd nlp-service && python -m pytest` — sidecar tests.
- Point the database at memory with `EVE_DB_PATH=':memory:'`, then
  `resetDatabase()` between tests for a clean, migrated schema.
- Coverage thresholds in `vitest.config.ts` are a ratchet set just below current
  coverage. Raise them as coverage grows; never lower them to go green.
- Known gap: Discord interaction handlers are largely uncovered — they need an
  interaction mocking harness. Pure logic and the database layer are well covered.

## CI

- `ci.yml` (PRs): node lint/build/coverage, python pytest, docker build of both
  images, and a compose smoke test that asserts the stack becomes healthy and
  that the bot health check correctly reports unhealthy when no bot is running.
- `deploy.yml` (main/tags): the same gates, then publishes **both** `eve` and
  `eve-nlp` to ghcr.io via a build matrix.
- `audit.yml` (weekly): `npm audit` and `pip-audit`, plus a separate job that
  re-enables the workflow so GitHub does not switch its schedule off after 60
  days without activity.

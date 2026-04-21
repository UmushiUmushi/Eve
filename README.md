[![Version][version-shield]](version-url)
[![Issues][issues-shield]][issues-url]
<center><img src="https://capsule-render.vercel.app/api?type=venom&height=200&color=gradient&text=Eve&reversal=false&animation=fadeIn"/></center>

# Discord Event And Thread Bot

Eve is a Discord bot for small-to-mid community servers (~20-100 members) that turns event announcements into organized threads with one click. When someone posts an event in a watched channel and mentions a configured role, Eve parses the message, shows the poster an editable preview, and on confirmation creates a thread, a Discord Scheduled Event, and links everything together. It also tracks emoji reactions to auto-pull interested users into the thread.

## Features

- **One-click event creation** — Post a message mentioning the trigger role, click the setup button, and Eve handles the rest
- **Smart event parsing** — Uses [spaCy](https://spacy.io/) NLP (dependency parsing + NER) and [parsedatetime](https://github.com/bear/parsedatetime) to extract dates, times, titles, and locations from natural language
- **Ephemeral setup flow** — Only the event creator and mods see the setup UI; the channel stays clean
- **Discord Scheduled Events** — Automatically creates a linked scheduled event with countdown
- **Reaction tracking** — React with the RSVP emoji and get auto-added to the event thread (works even if you reacted before the event was created)
- **"Interested" tracking** — Click "Interested" on the Discord Scheduled Event and get auto-added to the thread
- **Image support** — Auto-detects images from the original message for the scheduled event cover
- **Voice channel events** — Support for both address-based and voice channel locations
- **Interactive setup wizard** — Configure channels, role, timezone, and emoji in one screen

## Commands

All commands are subcommands under `/eve` and require the `ManageGuild` permission.

| Command | Description |
|---|---|
| `/eve setup` | Interactive setup wizard |
| `/eve channel add #channel` | Register an event channel |
| `/eve channel remove #channel` | Unregister an event channel |
| `/eve channel list` | Show all watched channels |
| `/eve role set @role` | Set the trigger role |
| `/eve emoji set` | Set the default RSVP emoji |
| `/eve timezone set` | Set the server default timezone (25 major timezones) |
| `/eve status` | Show current configuration |

## How It Works

### Creating Events

#### Auto-Detection

1. **Someone posts** an event message in a watched channel, mentioning the trigger role
2. **Eve replies** with a detection message that pings the poster: "@user and mods can set this up"
3. **The poster (or a mod) clicks** the setup button — the detection message is deleted and a private preview appears with parsed event details
4. **They can edit** the title, date, time, location, timezone, and image
5. **On confirm**, Eve creates a Discord Scheduled Event, a thread on the original message, and links them together. If event or thread creation fails, the entire flow fails with a clear error message
6. **Reactions** with the RSVP emoji auto-add users to the thread (including any reactions placed before the event was created)
7. Users who click **"Interested"** on the Discord Scheduled Event are also auto-added to the thread

#### Context Menu

Right-click any message → Apps → **Create Event** to create an event manually. Eve shows the same private preview and setup flow — no public "Event detected" message is posted. Works on any message in the server, regardless of channel or role.

### Deleting Events

#### Auto-Detection

1. **When a tracked event message is deleted** and the scheduled event still exists, Eve posts: "A tracked event message was deleted — Clean up?"
2. **Click "Clean Up"** — the prompt is deleted and a delete modal opens showing event details, with an optional thread deletion checkbox
3. **Click "Dismiss"** to remove tracking but keep the thread and scheduled event intact
4. The cleanup prompt **auto-deletes after 24 hours** if no action is taken
5. If the scheduled event was already deleted before the message, Eve silently cleans up the database — no prompt needed

#### Context Menu

Right-click a tracked event message → Apps → **Delete Event**. A modal appears showing event details and links as read-only text, a thread deletion checkbox, and a confirmation checkbox. On confirm, Eve deletes the scheduled event, the original message, optionally the thread, and removes tracking from the database. Only the event creator or users with Manage Events permission can use this.

## Self-Hosting

### Prerequisites

- Node.js 20+
- Python 3.12+ (for the NLP service)
- A Discord bot token with the **Message Content** privileged intent enabled

### Discord Setup

1. Create a Discord application at https://discord.com/developers/applications
2. Create a bot and enable the **Message Content** privileged intent
3. Generate an invite link with these permissions:
   - Send Messages
   - Create Public Threads
   - Manage Threads
   - Add Reactions
   - Read Message History
   - Manage Events
   - Use External Emojis

### Running with Docker (recommended)

```bash
docker run -d --env-file .env --name eve ghcr.io/UmushiUmushi/eve:latest
```

Or with Docker Compose:

```bash
docker compose up -d
```

### Running from Source

```bash
git clone https://github.com/UmushiUmushi/eve.git
cd eve
cp .env.example .env
# Edit .env with your DISCORD_TOKEN, DISCORD_CLIENT_ID, and NLP_SERVICE_URL

# Start the NLP service (in a separate terminal)
cd nlp-service
pip install -r requirements.txt
python -m spacy download en_core_web_sm
uvicorn main:app --port 24000

# Start the bot
cd ..
npm install
npm run build
npm start
```

### Environment Variables

| Variable | Required | Description |
|---|---|---|
| `DISCORD_TOKEN` | Yes | Bot token from Discord developer portal |
| `DISCORD_CLIENT_ID` | Yes | Application ID for command registration |
| `NLP_SERVICE_URL` | No | URL of the NLP sidecar service (default: `http://eve-nlp:24000`) |

Slash commands are registered automatically on bot startup.

## Development

```bash
npm run dev       # Hot-reload development server
npm run build     # Type-check and compile
npm test          # Run tests
npm run lint      # Lint
```

## Tech Stack

- **TypeScript** with discord.js v14
- **SQLite** via better-sqlite3 (no external database needed)
- **Python** FastAPI sidecar for NLP processing
- **spaCy** for NER and dependency parsing (title/location extraction)
- **parsedatetime** for structured date/time resolution
- **Docker** multi-stage builds for production

## Future Ideas (not in v1)

- Pluggable LLM-based event parser (local Ollama, OpenAI, Anthropic)
- Recurring events
- Event reminders
- Web dashboard
- Multi-role support
- Event templates
- Multi-day events
- Edit event flow
- 'Remove from thread' handlers

[version-shield]: https://img.shields.io/github/v/release/UmushiUmushi/Eve?style=for-the-badge&label=latest
[version-url]: https://github.com/UmushiUmushi/Eve/releases
[issues-shield]: https://img.shields.io/github/issues/UmushiUmushi/Eve?style=for-the-badge
[issues-url]: https://github.com/UmushiUmushi/Eve/issues

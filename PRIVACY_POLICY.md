# Eve Bot — Privacy Policy

**Last updated:** August 27, 2026

## 1. Introduction

This Privacy Policy explains what data Eve ("the Bot") collects, why it is collected, how it is stored, and your rights regarding that data. We are committed to collecting only the minimum data necessary for the Bot to function.

## 2. Data We Collect

The Bot stores the following data in a local SQLite database on the host server:

### Server Configuration Data

| Data | Purpose |
|---|---|
| Guild (server) ID | Identify which server a configuration belongs to |
| Channel IDs | Track which channels are watched for event posts |
| Role IDs | Identify which role triggers event creation |
| Default emoji | Server's chosen RSVP emoji |
| Timezone | Server's configured timezone for event scheduling |

### Event Data

| Data | Purpose |
|---|---|
| Guild ID | Associate events with their server |
| Channel ID | Know which channel the event originated in |
| Message ID | Link back to the original event post |
| Thread ID | Reference the created discussion thread |
| Scheduled Event ID | Reference the Discord Scheduled Event |
| RSVP emoji | Track which emoji to monitor for reactions |
| Creator's User ID | Attribute who created the event |
| Creation timestamp | Record when the event was created |

### Temporary Detection Data

| Data | Purpose |
|---|---|
| Detection message ID | Track the Bot's prompt message for auto-cleanup |
| Original message ID | Link the prompt to the triggering message |
| Creation timestamp | Determine when to auto-delete stale prompts (24 hours) |

### Message Content (processed, not stored in the database)

When you post in a watched channel and mention the trigger role, or use the
**Create Event** command on a message, the Bot reads that message in order to
extract the event details:

| Data | How it is handled |
|---|---|
| Message text | Sent to the Bot's own parsing service to extract a title, date, time and location. Processed in memory and **not written to the Bot's database.** |
| Your display name | Sent alongside the text so phrases like "at my place" can be resolved to a readable location. Not written to the database. |
| Attached or embedded image | Fetched at event creation and used as the Discord Scheduled Event cover image. |

Two consequences worth being explicit about:

- **The message text leaves the Bot process.** It is sent to a parsing service
  (the "NLP sidecar") that runs alongside the Bot on the same host and is not
  exposed to the public internet. It is not sent to any third party.
- **Up to 800 characters of your message are copied into the Discord Scheduled
  Event description.** That copy lives in Discord, not in the Bot's database,
  and is removed when the scheduled event is deleted.

### Operational Logs

The Bot writes operational logs to standard output so its operator can diagnose
failures. These contain guild, channel, user and message **IDs**, along with
error details and timing — never message text and never your bot token.

Logs are transient: they live only as long as the host's container log
retention. They are used solely for debugging and are not analytics, are not
aggregated into profiles, and are not shared.

## 3. Data We Do NOT Collect

- **Message text is never written to the Bot's database.** It is processed in
  memory to extract event details (see "Message Content" above)
- User profile information beyond the display name used during parsing, and the
  creator's user ID stored against an event
- Direct messages
- Voice or video data
- Reaction data beyond the act of adding a user to a thread
- Data from channels not explicitly configured as watched channels — except for
  messages you explicitly target with the **Create Event** command
- Analytics, advertising identifiers, behavioural profiles, or usage tracking

## 4. How Data Is Used

All collected data is used exclusively to provide the Bot's core functionality:

- Detecting event posts in configured channels
- Creating and managing threads and scheduled events
- Tracking RSVP reactions to add users to event threads
- Cleaning up stale detection messages

Data is never used for advertising, profiling, analytics, or any purpose beyond operating the Bot.

## 5. Data Storage and Security

- All persistent data is stored in a SQLite database on the server hosting the Bot
- No data is transmitted to any third-party service. The Bot communicates only
  with Discord's API, and with its own parsing service running on the same host
- The database is stored locally and is not publicly accessible
- Operational logs are written to the host's container logs and are retained
  only as long as that host retains them
- Self-hosted instances store data on the operator's own infrastructure; this policy applies to the officially hosted instance

## 6. Data Retention

- **Server configuration** is retained as long as the Bot is in the server
- **Event data** is retained until the event is deleted, or automatically pruned 7 days after the event's end time
- **Detection messages** are automatically cleaned up after 24 hours
- **In-memory pending events** (unconfirmed event setups) are not persisted and are lost on Bot restart
- **Parsed message text** is discarded as soon as the event is created or the setup is cancelled
- **Operational logs** persist only for as long as the host's log retention

## 7. Data Deletion

### Automatic

- Pending detection messages are auto-deleted after 24 hours
- In-memory pending event data is cleared on Bot restart
- Tracked events are pruned automatically 7 days after the event ends

### On Request

- **Remove the Bot from your server:** All configuration data for your server can be deleted upon request
- **Request data deletion:** Server administrators can request deletion of all data associated with their guild by contacting us (see Contact section below)

### Self-hosted Instances

If you self-host Eve, you have full control over the SQLite database and can delete any data at any time.

## 8. Children's Privacy

The Bot does not knowingly collect data from children under 13 (or the minimum age required in your jurisdiction). Use of the Bot is subject to Discord's own age requirements.

## 9. Third-Party Services

The Bot interacts solely with the Discord API. Discord's own privacy policy
applies to data processed by Discord — including the copy of your message text
that appears in a Scheduled Event description. We encourage you to review
[Discord's Privacy Policy](https://discord.com/privacy).

The Bot's parsing service is part of the Bot itself, runs on the same host, and
is not a third party.

## 10. Changes to This Policy

We may update this Privacy Policy from time to time. Changes will be reflected by the "Last updated" date at the top of this document and communicated via the Bot's GitHub repository.

## 11. Contact

For privacy questions, data deletion requests, or concerns, please open an issue on the [GitHub repository](https://github.com/UmushiUmushi/eve).

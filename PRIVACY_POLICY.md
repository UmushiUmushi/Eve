# Eve Bot — Privacy Policy

**Last updated:** April 9, 2026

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

## 3. Data We Do NOT Collect

- Message content (the Bot reads messages in real time to parse events but does not store message text)
- User profile information, usernames, or display names
- Direct messages
- Voice or video data
- Reaction data beyond the act of adding a user to a thread
- Data from channels not explicitly configured as watched channels
- Analytics, telemetry, or usage tracking data

## 4. How Data Is Used

All collected data is used exclusively to provide the Bot's core functionality:

- Detecting event posts in configured channels
- Creating and managing threads and scheduled events
- Tracking RSVP reactions to add users to event threads
- Cleaning up stale detection messages

Data is never used for advertising, profiling, analytics, or any purpose beyond operating the Bot.

## 5. Data Storage and Security

- All data is stored in a SQLite database on the server hosting the Bot
- No data is transmitted to third-party services (other than Discord's API, which is required for the Bot to function)
- The database is stored locally and is not publicly accessible
- Self-hosted instances store data on the operator's own infrastructure; this policy applies to the officially hosted instance

## 6. Data Retention

- **Server configuration** is retained as long as the Bot is in the server
- **Event data** is retained indefinitely to maintain thread and scheduled event references
- **Detection messages** are automatically cleaned up after 24 hours
- **In-memory pending events** (unconfirmed event setups) are not persisted and are lost on Bot restart

## 7. Data Deletion

### Automatic

- Pending detection messages are auto-deleted after 24 hours
- In-memory pending event data is cleared on Bot restart

### On Request

- **Remove the Bot from your server:** All configuration data for your server can be deleted upon request
- **Request data deletion:** Server administrators can request deletion of all data associated with their guild by contacting us (see Contact section below)

### Self-hosted Instances

If you self-host Eve, you have full control over the SQLite database and can delete any data at any time.

## 8. Children's Privacy

The Bot does not knowingly collect data from children under 13 (or the minimum age required in your jurisdiction). Use of the Bot is subject to Discord's own age requirements.

## 9. Third-Party Services

The Bot interacts solely with the Discord API to function. Discord's own privacy policy applies to data processed by Discord. We encourage you to review [Discord's Privacy Policy](https://discord.com/privacy).

## 10. Changes to This Policy

We may update this Privacy Policy from time to time. Changes will be reflected by the "Last updated" date at the top of this document and communicated via the Bot's GitHub repository.

## 11. Contact

For privacy questions, data deletion requests, or concerns, please open an issue on the [GitHub repository](https://github.com/UmushiUmushi/eve).

import { MessageReaction, User, PartialMessageReaction, PartialUser, GuildScheduledEvent, PartialGuildScheduledEvent } from 'discord.js';
import { getTrackedEventByMessage, getTrackedEventByScheduledEvent } from '../database/queries.js';
import { contextLogger } from '../util/log.js';

export async function handleReactionAdd(
  reaction: MessageReaction | PartialMessageReaction,
  user: User | PartialUser,
): Promise<void> {
  // Ignore bots
  if (user.bot) return;

  // Handle partial reactions (uncached messages)
  if (reaction.partial) {
    try {
      await reaction.fetch();
    } catch {
      return;
    }
  }

  const messageId = reaction.message.id;
  const tracked = getTrackedEventByMessage(messageId);
  if (!tracked) return;

  // Check if the reaction matches the RSVP emoji
  const reactionEmoji = reaction.emoji.name ?? reaction.emoji.toString();
  if (reactionEmoji !== tracked.rsvp_emoji && reaction.emoji.toString() !== tracked.rsvp_emoji) return;

  // Add the user to the thread
  try {
    const channel = reaction.message.channel;
    if (!channel.isTextBased()) return;

    const thread = await reaction.message.guild?.channels.fetch(tracked.thread_id);
    if (thread?.isThread()) {
      await thread.members.add(user.id);
    }
  } catch (err) {
    contextLogger({
      guildId: tracked.guild_id,
      messageId: tracked.message_id,
      userId: user.id,
    }).warn({ err, threadId: tracked.thread_id }, 'Failed to add user to thread via reaction');
  }
}

export async function handleScheduledEventUserAdd(
  event: GuildScheduledEvent | PartialGuildScheduledEvent,
  user: User,
): Promise<void> {
  if (user.bot) return;

  const tracked = getTrackedEventByScheduledEvent(event.id);
  if (!tracked) return;

  try {
    const guild = event.guild ?? await event.client.guilds.fetch(tracked.guild_id);
    const thread = await guild.channels.fetch(tracked.thread_id);
    if (thread?.isThread()) {
      await thread.members.add(user.id);
    }
  } catch (err) {
    contextLogger({
      guildId: tracked.guild_id,
      messageId: tracked.message_id,
      userId: user.id,
    }).warn({ err, threadId: tracked.thread_id }, 'Failed to add user to thread via scheduled event interest');
  }
}

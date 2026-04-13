import { Client, Guild } from 'discord.js';

// Matches Discord custom emoji format: <:name:id> or <a:name:id>
const CUSTOM_EMOJI_REGEX = /^<a?:(\w+):(\d+)>$/;

// Matches a single Unicode emoji (covers most common emoji including keycap, flag, and ZWJ sequences)
const UNICODE_EMOJI_REGEX = /^[\p{Emoji_Presentation}\p{Extended_Pictographic}](\u{FE0F}?\u{200D}[\p{Emoji_Presentation}\p{Extended_Pictographic}])*\u{FE0F}?$/u;

export interface EmojiValidation {
  valid: boolean;
  warning: string | null;
}

/**
 * Validates whether an emoji string can be used by the bot for reactions in the given guild.
 *
 * - Unicode emojis are always valid.
 * - Custom emojis must be accessible to the bot (in the current guild or a guild the bot is in
 *   with UseExternalEmojis permission).
 * - Arbitrary text that isn't a recognized emoji format is flagged.
 */
export function validateEmoji(emoji: string, guild: Guild): EmojiValidation {
  // Check for custom emoji format
  const customMatch = emoji.match(CUSTOM_EMOJI_REGEX);
  if (customMatch) {
    const emojiId = customMatch[2];

    // Check if this emoji exists in the current guild
    if (guild.emojis.cache.has(emojiId)) {
      return { valid: true, warning: null };
    }

    // Check if the bot can see this emoji from any guild it's in
    const botEmoji = guild.client.emojis.cache.get(emojiId);
    if (botEmoji) {
      return {
        valid: true,
        warning: `This emoji is from **${botEmoji.guild.name}**, not this server. It will work as long as the bot remains in that server and has the **Use External Emojis** permission here.`,
      };
    }

    return {
      valid: false,
      warning: `The bot doesn't have access to this emoji. It may be from a server the bot isn't in, or it may have been deleted.`,
    };
  }

  // Check for Unicode emoji
  if (UNICODE_EMOJI_REGEX.test(emoji)) {
    return { valid: true, warning: null };
  }

  // Not a recognized emoji format
  return {
    valid: false,
    warning: `This doesn't appear to be a valid emoji. Use a standard emoji (e.g. \`🎟️\`) or a custom emoji from this server.`,
  };
}

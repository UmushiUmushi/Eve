import {
  Guild,
  Message,
  MessageFlags,
  PermissionFlagsBits,
  type PartialMessage,
} from 'discord.js';

/** Spread into an interaction reply to make it ephemeral. */
export const EPHEMERAL = { flags: MessageFlags.Ephemeral } as const;

/**
 * Best-effort display name for a user id.
 *
 * Prefers the guild member's display name (nickname aware), falls back to the
 * global user, then to a placeholder. Used by both delete flows, which run long
 * after the event was created and may be looking at someone who has left.
 */
export async function resolveDisplayName(guild: Guild, userId: string): Promise<string> {
  try {
    const member = await guild.members.fetch(userId);
    return member.displayName;
  } catch {
    // Not a member any more — fall through to the global user.
  }

  try {
    const user = await guild.client.users.fetch(userId);
    return user.displayName;
  } catch {
    return 'Unknown user';
  }
}

/**
 * First usable image on a message, for the scheduled event cover.
 * Attachment by content type, then embed image, then embed thumbnail.
 */
export function extractImageUrl(message: Message | PartialMessage): string | undefined {
  return (
    message.attachments?.find((a) => a.contentType?.startsWith('image/'))?.url ??
    message.embeds?.find((e) => e.image)?.image?.url ??
    message.embeds?.find((e) => e.thumbnail)?.thumbnail?.url
  );
}

/**
 * Remove role mentions from text destined for a scheduled event description.
 *
 * The trigger role mention is how a user invokes Eve, not part of what they are
 * describing — copying it verbatim into the event puts a stray "@Events" at the
 * front of every description. Discord renders the mention there, so it reads as
 * though the event is pinging a role it isn't.
 *
 * Strips every role mention rather than only the configured trigger, since a
 * role ping carries nothing in an event description either way, then tidies the
 * whitespace the removal leaves behind.
 */
export function stripRoleMentions(text: string): string {
  return text
    .replace(/<@&\d+>/g, '')
    // [^\S\n] is horizontal whitespace only — newlines are structure here.
    .replace(/[^\S\n]{2,}/g, ' ')
    .replace(/^[^\S\n]+|[^\S\n]+$/gm, '')
    .trim();
}

/** Minimal shape shared by the interaction types that gate event management. */
interface PermissionCheckable {
  user: { id: string };
  memberPermissions: { has(perm: bigint): boolean } | null;
}

/**
 * Event management is allowed for the person who owns the event and for mods.
 * "Owner" is the original poster during setup, and the recorded creator afterwards.
 */
export function canManageEvent(interaction: PermissionCheckable, ownerId: string): boolean {
  if (interaction.user.id === ownerId) return true;
  return interaction.memberPermissions?.has(PermissionFlagsBits.ManageEvents) ?? false;
}

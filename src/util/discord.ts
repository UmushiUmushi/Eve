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

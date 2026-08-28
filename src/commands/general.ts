import {
  SlashCommandBuilder,
  ChatInputCommandInteraction,
  PermissionFlagsBits,
  ChannelType,
  MessageFlags,
} from 'discord.js';
import {
  addWatchedChannel,
  removeWatchedChannel,
  getWatchedChannels,
  setTriggerRole,
  getTriggerRole,
  setGuildEmoji,
  setGuildTimezone,
  getGuildConfig,
} from '../database/queries.js';
import { handleSetupCommand } from './setup.js';
import { TIMEZONES, getTimezoneLabel } from '../util/timezones.js';
import { validateEmoji } from '../util/emoji.js';

export const eveCommand = new SlashCommandBuilder()
  .setName('eve')
  .setDescription('Configure the Eve event bot')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommandGroup((group) =>
    group
      .setName('channel')
      .setDescription('Manage watched event channels')
      .addSubcommand((sub) =>
        sub
          .setName('add')
          .setDescription('Register a channel as an event channel')
          .addChannelOption((opt) =>
            opt
              .setName('channel')
              .setDescription('The channel to watch')
              .setRequired(true)
              .addChannelTypes(ChannelType.GuildText),
          ),
      )
      .addSubcommand((sub) =>
        sub
          .setName('remove')
          .setDescription('Unregister an event channel')
          .addChannelOption((opt) =>
            opt
              .setName('channel')
              .setDescription('The channel to stop watching')
              .setRequired(true)
              .addChannelTypes(ChannelType.GuildText),
          ),
      )
      .addSubcommand((sub) =>
        sub.setName('list').setDescription('Show all watched channels'),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('role')
      .setDescription('Set the trigger role')
      .addRoleOption((opt) =>
        opt
          .setName('role')
          .setDescription('The role that triggers event creation when mentioned')
          .setRequired(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('emoji')
      .setDescription('Set the default RSVP emoji')
      .addStringOption((opt) =>
        opt.setName('emoji').setDescription('The emoji to use for RSVPs').setRequired(true),
      ),
  )
  .addSubcommand((sub) =>
    sub
      .setName('timezone')
      .setDescription('Set the server default timezone')
      .addStringOption((opt) =>
        opt
          .setName('timezone')
          .setDescription('Select your timezone from the list')
          .setRequired(true)
          .addChoices(...TIMEZONES.map((tz) => ({ name: tz.label, value: tz.value }))),
      ),
  )
  .addSubcommand((sub) =>
    sub.setName('setup').setDescription('Interactive setup wizard for Eve'),
  )
  .addSubcommand((sub) =>
    sub.setName('status').setDescription('Show current Eve configuration'),
  );

export async function handleEveCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  const guildId = interaction.guildId!;
  const group = interaction.options.getSubcommandGroup(false);
  const subcommand = interaction.options.getSubcommand();

  if (group === 'channel') {
    await handleChannelCommands(interaction, guildId, subcommand);
  } else {
    switch (subcommand) {
      case 'role':
        await handleRoleSet(interaction, guildId);
        break;
      case 'emoji':
        await handleEmojiSet(interaction, guildId);
        break;
      case 'timezone':
        await handleTimezoneSet(interaction, guildId);
        break;
      case 'setup':
        await handleSetupCommand(interaction);
        break;
      case 'status':
        await handleStatus(interaction, guildId);
        break;
    }
  }
}

async function handleChannelCommands(
  interaction: ChatInputCommandInteraction,
  guildId: string,
  subcommand: string,
): Promise<void> {
  switch (subcommand) {
    case 'add': {
      const channel = interaction.options.getChannel('channel', true);
      addWatchedChannel(guildId, channel.id);
      await interaction.reply({ content: `-# ✅ Now watching <#${channel.id}> for events`, flags: MessageFlags.Ephemeral });
      break;
    }
    case 'remove': {
      const channel = interaction.options.getChannel('channel', true);
      const removed = removeWatchedChannel(guildId, channel.id);
      if (removed) {
        await interaction.reply({ content: `-# ✅ Stopped watching <#${channel.id}>`, flags: MessageFlags.Ephemeral });
      } else {
        await interaction.reply({ content: `-# *⚠️ <#${channel.id}> wasn't being watched*`, flags: MessageFlags.Ephemeral });
      }
      break;
    }
    case 'list': {
      const channels = getWatchedChannels(guildId);
      if (channels.length === 0) {
        await interaction.reply({ content: '-# No channels are being watched. Use `/eve channel add` to add one.', flags: MessageFlags.Ephemeral });
      } else {
        const list = channels.map((id) => `<#${id}>`).join(', ');
        await interaction.reply({ content: `-# Watched channels: ${list}`, flags: MessageFlags.Ephemeral });
      }
      break;
    }
  }
}

async function handleRoleSet(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  const role = interaction.options.getRole('role', true);
  setTriggerRole(guildId, role.id);
  await interaction.reply({ content: `-# ✅ Trigger role set to <@&${role.id}>`, flags: MessageFlags.Ephemeral });
}

async function handleEmojiSet(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  const emoji = interaction.options.getString('emoji', true);
  const { valid, warning } = validateEmoji(emoji, interaction.guild!);

  if (!valid) {
    await interaction.reply({ content: `-# *⚠️ ${warning} The emoji was not saved.*`, flags: MessageFlags.Ephemeral });
    return;
  }

  setGuildEmoji(guildId, emoji);
  const message = `-# ✅ Default RSVP emoji set to ${emoji}`;
  await interaction.reply({ content: warning ? `${message}\n-# *⚠️ ${warning}*` : message, flags: MessageFlags.Ephemeral });
}

async function handleTimezoneSet(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  const timezone = interaction.options.getString('timezone', true);

  // Validate timezone
  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
  } catch {
    await interaction.reply({
      content: `-# *⚠️ Invalid timezone: \`${timezone}\`. Please select a timezone from the available options.*`,
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  setGuildTimezone(guildId, timezone);
  await interaction.reply({ content: `-# ✅ Timezone set to ${getTimezoneLabel(timezone)}`, flags: MessageFlags.Ephemeral });
}

async function handleStatus(interaction: ChatInputCommandInteraction, guildId: string): Promise<void> {
  const config = getGuildConfig(guildId);
  const channels = getWatchedChannels(guildId);
  const roleId = getTriggerRole(guildId);

  const channelList = channels.length > 0
    ? channels.map((id) => `<#${id}>`).join(', ')
    : '*None configured*';

  const roleDisplay = roleId ? `<@&${roleId}>` : '*None configured*';

  const { warning: emojiWarning } = validateEmoji(config.default_emoji, interaction.guild!);
  const emojiValue = emojiWarning
    ? `${config.default_emoji} ⚠️`
    : config.default_emoji;

  const embed = {
    title: '🌙 Eve Configuration',
    fields: [
      { name: 'Watched Channels', value: channelList, inline: false },
      { name: 'Trigger Role', value: roleDisplay, inline: true },
      { name: 'RSVP Emoji', value: emojiValue, inline: true },
      { name: 'Timezone', value: getTimezoneLabel(config.timezone), inline: true },
      ...(emojiWarning ? [{ name: '\u200b', value: `*⚠️ ${emojiWarning}*`, inline: false }] : []),
    ],
    color: 0x5865f2,
  };

  await interaction.reply({ embeds: [embed], flags: MessageFlags.Ephemeral });
}

import {
  ChatInputCommandInteraction,
  ActionRowBuilder,
  ChannelSelectMenuBuilder,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuInteraction,
  RoleSelectMenuInteraction,
  StringSelectMenuInteraction,
  ButtonInteraction,
  ChannelType,
  ComponentType,
  Guild,
  MessageFlags,
  SeparatorSpacingSize,
  type TextDisplayComponentData,
  type SeparatorComponentData,
  type TopLevelComponentData,
} from 'discord.js';
import {
  addWatchedChannel,
  removeWatchedChannel,
  getWatchedChannels,
  setTriggerRole,
  setGuildTimezone,
  getGuildConfig,
  getTriggerRole,
} from '../database/queries.js';
import { validateEmoji } from '../util/emoji.js';
import { TIMEZONES, getTimezoneLabel } from '../util/timezones.js';

// In-memory state for pending setups, keyed by interaction user + guild
interface SetupState {
  channels: string[];
  roleId: string | null;
  timezone: string;
  emoji: string;
}

const SUBTITLE_CHANNELS = 'The channels Eve watches for event posts';
const SUBTITLE_ROLE = 'The role that must be mentioned to trigger event creation';
const SUBTITLE_TIMEZONE = 'Used for scheduling events in the correct time';
const SUBTITLE_EMOJI = 'Use `/eve emoji` to change the RSVP emoji';

interface EmojiLineResult {
  line: string;
  warning: string | null;
}

function buildEmojiLine(emoji: string, guild: Guild): EmojiLineResult {
  const { warning } = validateEmoji(emoji, guild);
  const line = warning
    ? `**RSVP Emoji:** ${emoji} ⚠️\n-# ${SUBTITLE_EMOJI}`
    : `**RSVP Emoji:** ${emoji}\n-# ${SUBTITLE_EMOJI}`;
  return { line, warning };
}

function buildDetailsContent(channelList: string, roleDisplay: string, timezone: string, emojiResult: EmojiLineResult): string {
  const lines = [
    `**Channels:** ${channelList}`,
    `-# ${SUBTITLE_CHANNELS}`,
    `**Trigger Role:** ${roleDisplay}`,
    `-# ${SUBTITLE_ROLE}`,
    `**Timezone:** \`${getTimezoneLabel(timezone)}\``,
    `-# ${SUBTITLE_TIMEZONE}`,
    emojiResult.line,
  ];
  if (emojiResult.warning) {
    lines.push('', `-# *⚠️ ${emojiResult.warning}*`);
  }
  return lines.join('\n');
}

const pendingSetups = new Map<string, SetupState>();

function setupKey(userId: string, guildId: string): string {
  return `${userId}:${guildId}`;
}

export async function handleSetupCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  const guildId = interaction.guildId!;
  const config = getGuildConfig(guildId);
  const existingChannels = getWatchedChannels(guildId);
  const existingRole = getTriggerRole(guildId);

  // Initialize state with existing config
  const key = setupKey(interaction.user.id, guildId);
  pendingSetups.set(key, {
    channels: existingChannels,
    roleId: existingRole,
    timezone: config.timezone,
    emoji: config.default_emoji,
  });

  const state = pendingSetups.get(key)!;

  await interaction.reply({
    ...buildSetupPayload(state, interaction.guild!),
    flags: [MessageFlags.Ephemeral, MessageFlags.IsComponentsV2],
  });
}

function buildSetupPayload(state: SetupState, guild: Guild) {
  return {
    components: [...buildSetupMessageComponents(state, guild), ...buildSetupComponents(state)],
    flags: [MessageFlags.IsComponentsV2] as const,
  };
}

function buildSetupMessageComponents(state: SetupState, guild: Guild): TopLevelComponentData[] {
  const channelList = state.channels.length > 0
    ? state.channels.map((id) => `<#${id}>`).join(', ')
    : '*None selected*';
  const roleDisplay = state.roleId ? `<@&${state.roleId}>` : '*None selected*';

  const emojiResult = buildEmojiLine(state.emoji, guild);

  const header: TextDisplayComponentData = {
    type: ComponentType.TextDisplay,
    content: '## 🌙 Eve Setup',
  };

  const sep: SeparatorComponentData = {
    type: ComponentType.Separator,
    divider: true,
    spacing: SeparatorSpacingSize.Small,
  };

  const details: TextDisplayComponentData = {
    type: ComponentType.TextDisplay,
    content: buildDetailsContent(channelList, roleDisplay, state.timezone, emojiResult),
  };

  return [header, sep, details, sep];
}

function buildSetupComponents(state: SetupState) {
  const channelMenu = new ChannelSelectMenuBuilder()
    .setCustomId('eve_setup_channels')
    .setPlaceholder('Select event channel(s)')
    .setChannelTypes(ChannelType.GuildText)
    .setMinValues(1)
    .setMaxValues(10);

  if (state.channels.length > 0) {
    channelMenu.setDefaultChannels(state.channels);
  }

  const channelSelect = new ActionRowBuilder<ChannelSelectMenuBuilder>().addComponents(channelMenu);

  const roleMenu = new RoleSelectMenuBuilder()
    .setCustomId('eve_setup_role')
    .setPlaceholder('Select trigger role');

  if (state.roleId) {
    roleMenu.setDefaultRoles([state.roleId]);
  }

  const roleSelect = new ActionRowBuilder<RoleSelectMenuBuilder>().addComponents(roleMenu);

  const timezoneSelect = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('eve_setup_timezone')
      .setPlaceholder('Select timezone')
      .addOptions(
        TIMEZONES.map((tz) =>
          new StringSelectMenuOptionBuilder()
            .setLabel(tz.label)
            .setValue(tz.value)
            .setDefault(tz.value === state.timezone),
        ),
      ),
  );

  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('eve_setup_confirm')
      .setLabel('Confirm')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Success),
  );

  return [channelSelect, roleSelect, timezoneSelect, buttons];
}

export async function handleSetupChannelSelect(interaction: ChannelSelectMenuInteraction): Promise<void> {
  const key = setupKey(interaction.user.id, interaction.guildId!);
  const state = pendingSetups.get(key);
  if (!state) {
    await interaction.reply({ content: '-# Setup session expired. Run `/eve setup` again.', flags: MessageFlags.Ephemeral });
    return;
  }

  state.channels = interaction.values;

  await interaction.update(buildSetupPayload(state, interaction.guild!));
}

export async function handleSetupRoleSelect(interaction: RoleSelectMenuInteraction): Promise<void> {
  const key = setupKey(interaction.user.id, interaction.guildId!);
  const state = pendingSetups.get(key);
  if (!state) {
    await interaction.reply({ content: '-# Setup session expired. Run `/eve setup` again.', flags: MessageFlags.Ephemeral });
    return;
  }

  state.roleId = interaction.values[0];

  await interaction.update(buildSetupPayload(state, interaction.guild!));
}

export async function handleSetupTimezoneSelect(interaction: StringSelectMenuInteraction): Promise<void> {
  const key = setupKey(interaction.user.id, interaction.guildId!);
  const state = pendingSetups.get(key);
  if (!state) {
    await interaction.reply({ content: '-# Setup session expired. Run `/eve setup` again.', flags: MessageFlags.Ephemeral });
    return;
  }

  state.timezone = interaction.values[0];

  await interaction.update(buildSetupPayload(state, interaction.guild!));
}

export async function handleSetupConfirm(interaction: ButtonInteraction): Promise<void> {
  const guildId = interaction.guildId!;
  const key = setupKey(interaction.user.id, guildId);
  const state = pendingSetups.get(key);
  if (!state) {
    await interaction.reply({ content: '-# Setup session expired. Run `/eve setup` again.', flags: MessageFlags.Ephemeral });
    return;
  }

  if (state.channels.length === 0) {
    await interaction.reply({ content: '-# Please select at least one channel.', flags: MessageFlags.Ephemeral });
    return;
  }

  if (!state.roleId) {
    await interaction.reply({ content: '-# Please select a trigger role.', flags: MessageFlags.Ephemeral });
    return;
  }

  // Apply all settings
  // Sync watched channels: remove old ones not in new list, add new ones
  const existingChannels = getWatchedChannels(guildId);
  for (const ch of existingChannels) {
    if (!state.channels.includes(ch)) removeWatchedChannel(guildId, ch);
  }
  for (const ch of state.channels) {
    addWatchedChannel(guildId, ch);
  }

  setTriggerRole(guildId, state.roleId);
  setGuildTimezone(guildId, state.timezone);

  pendingSetups.delete(key);

  const channelList = state.channels.map((id) => `<#${id}>`).join(', ');
  const emojiResult = buildEmojiLine(state.emoji, interaction.guild!);

  const sep: SeparatorComponentData = {
    type: ComponentType.Separator,
    divider: true,
    spacing: SeparatorSpacingSize.Small,
  };

  await interaction.update({
    components: [
      {
        type: ComponentType.TextDisplay,
        content: '## ✅ Eve is set up!',
      } satisfies TextDisplayComponentData,
      sep,
      {
        type: ComponentType.TextDisplay,
        content: buildDetailsContent(channelList, `<@&${state.roleId}>`, state.timezone, emojiResult),
      } satisfies TextDisplayComponentData,
      sep,
      {
        type: ComponentType.TextDisplay,
        content: `-# Post a message in a watched channel and mention <@&${state.roleId}> to create an event.`,
      } satisfies TextDisplayComponentData,
    ],
    flags: [MessageFlags.IsComponentsV2],
  });
}

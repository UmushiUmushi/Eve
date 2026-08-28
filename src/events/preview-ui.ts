import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  ComponentType,
  FileUploadBuilder,
  LabelBuilder,
  MessageFlags,
  ModalBuilder,
  SeparatorSpacingSize,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  TextInputBuilder,
  TextInputStyle,
} from 'discord.js';
import type {
  TextDisplayComponentData,
  SeparatorComponentData,
  SectionComponentData,
  ThumbnailComponentData,
} from 'discord.js';
import { getTimezoneLabel, TIMEZONES } from '../util/timezones.js';
import { PendingEvent } from '../types.js';
import { formatTimeDisplay } from './validators.js';

const sep: SeparatorComponentData = {
  type: ComponentType.Separator,
  divider: true,
  spacing: SeparatorSpacingSize.Small,
};

export function buildPreviewPayload(messageId: string, pending: PendingEvent, flags?: number[]) {
  const details = pending.parsedDetails;
  const conf = details.confidence;

  const header: TextDisplayComponentData = {
    type: ComponentType.TextDisplay,
    content: '**📅 Event Preview**',
  };

  // Build location display
  let locationDisplay: string;
  if (pending.locationType === 'voice') {
    locationDisplay = pending.voiceChannelId ? `<#${pending.voiceChannelId}>` : 'not selected';
  } else {
    locationDisplay = details.location || 'not set';
  }

  // Section 1: Title–Timezone on the left, image thumbnail on the right
  const topLines = [
    `Title: \`${details.title}\`${!conf.title ? ' ⚠️' : ''}`,
    `Date: \`${details.date}\`${!conf.date ? ' ⚠️' : ''}`,
    `Time: \`${formatTimeDisplay(details.time)}\`${!conf.time ? ' ⚠️' : ''}`,
    `Timezone: \`${getTimezoneLabel(pending.timezone)}\``,
  ];

  const topSection: SectionComponentData = {
    type: ComponentType.Section,
    components: [
      { type: ComponentType.TextDisplay, content: topLines.join('\n') } as TextDisplayComponentData,
    ],
    accessory: pending.imageUrl
      ? { type: ComponentType.Thumbnail, media: { url: pending.imageUrl } } as ThumbnailComponentData
      : {
          type: ComponentType.Button,
          style: ButtonStyle.Secondary,
          customId: `eve_picture_${messageId}`,
          label: 'Add Picture',
          emoji: { name: '🖼️' },
        },
  };

  // Section 2: Location + RSVP on the left, change picture button on the right
  const bottomLines = [
    `Location: ${pending.locationType === 'voice' ? locationDisplay : `\`${locationDisplay}\``}${!conf.location && pending.locationType === 'address' ? ' ⚠️' : ''}`,
    `-# Members RSVP by reacting with ${pending.emoji}`,
  ];

  const hasGuessed = (!conf.title || !conf.date || !conf.time || (!conf.location && pending.locationType === 'address'));
  if (hasGuessed) {
    bottomLines.push('', `-# *⚠️ Some fields were guessed — review before confirming*`);
  }

  const bottomContent: TextDisplayComponentData = {
    type: ComponentType.TextDisplay,
    content: bottomLines.join('\n'),
  };

  const bottomSection: SectionComponentData | TextDisplayComponentData = pending.imageUrl
    ? {
        type: ComponentType.Section,
        components: [bottomContent],
        accessory: {
          type: ComponentType.Button,
          style: ButtonStyle.Secondary,
          customId: `eve_picture_${messageId}`,
          label: 'Change Picture',
          emoji: { name: '🖼️' },
        },
      } as SectionComponentData
    : bottomContent;

  const locTypeSelect = new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId(`eve_loctype_${messageId}`)
      .setPlaceholder('Location type')
      .addOptions(
        new StringSelectMenuOptionBuilder()
          .setLabel('📍 Address')
          .setValue('address')
          .setDescription('Free-text address')
          .setDefault(pending.locationType === 'address'),
        new StringSelectMenuOptionBuilder()
          .setLabel('🔊 Voice Channel')
          .setValue('voice')
          .setDescription('Pick a voice or stage channel')
          .setDefault(pending.locationType === 'voice'),
      ),
  );

  return {
    components: [
      header, sep, topSection, bottomSection, sep,
      locTypeSelect,
      buildActionButtons(messageId),
    ],
    flags: flags ?? [MessageFlags.IsComponentsV2],
  };
}

function buildActionButtons(messageId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`eve_confirm_${messageId}`)
      .setLabel('Confirm')
      .setEmoji('✅')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(`eve_edit_${messageId}`)
      .setLabel('Edit Details')
      .setEmoji('✏️')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`eve_cancel_${messageId}`)
      .setLabel('Cancel')
      .setEmoji('🚫')
      .setStyle(ButtonStyle.Secondary),
  );
}

/** Detection buttons on the public "Event detected" message. */
export function buildDetectionButtons(messageId: string): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId(`eve_setup_${messageId}`)
      .setLabel('Set Up Event')
      .setEmoji('📌')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(`eve_dismiss_${messageId}`)
      .setLabel('Dismiss')
      .setEmoji('❌')
      .setStyle(ButtonStyle.Secondary),
  );
}

export function buildEditModal(messageId: string, pending: PendingEvent): ModalBuilder {
  const details = pending.parsedDetails;

  const modal = new ModalBuilder()
    .setCustomId(`eve_modal_${messageId}`)
    .setTitle('Edit Event Details');

  const locationInput = pending.locationType === 'voice'
    ? new LabelBuilder()
        .setLabel('Voice Channel')
        .setChannelSelectMenuComponent(
          new ChannelSelectMenuBuilder()
            .setCustomId('voice_channel')
            .setChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice),
        )
    : new LabelBuilder()
        .setLabel('Location')
        .setTextInputComponent(
          new TextInputBuilder()
            .setCustomId('location')
            .setStyle(TextInputStyle.Short)
            .setValue(details.location)
            .setPlaceholder('123 Main St')
            .setRequired(false),
        );

  modal.addLabelComponents(
    new LabelBuilder()
      .setLabel('Title')
      .setTextInputComponent(
        new TextInputBuilder()
          .setCustomId('title')
          .setStyle(TextInputStyle.Short)
          .setValue(details.title)
          .setMaxLength(100)
          .setRequired(true),
      ),
    new LabelBuilder()
      .setLabel('Date (YYYY-MM-DD)')
      .setTextInputComponent(
        new TextInputBuilder()
          .setCustomId('date')
          .setStyle(TextInputStyle.Short)
          .setValue(details.date)
          .setPlaceholder('2026-03-25')
          .setRequired(true),
      ),
    new LabelBuilder()
      .setLabel('Time (HH:mm or HH:mm-HH:mm, 24h)')
      .setTextInputComponent(
        new TextInputBuilder()
          .setCustomId('time')
          .setStyle(TextInputStyle.Short)
          .setValue(details.time)
          .setPlaceholder('19:00 or 19:00-22:00')
          .setRequired(true),
      ),
    new LabelBuilder()
      .setLabel('Timezone')
      .setStringSelectMenuComponent(
        new StringSelectMenuBuilder()
          .setCustomId('timezone')
          .addOptions(
            TIMEZONES.map((tz) =>
              new StringSelectMenuOptionBuilder()
                .setLabel(tz.label)
                .setValue(tz.value)
                .setDefault(tz.value === pending.timezone),
            ),
          ),
      ),
    locationInput,
  );

  return modal;
}

export function buildPictureModal(messageId: string): ModalBuilder {
  const modal = new ModalBuilder()
    .setCustomId(`eve_picmodal_${messageId}`)
    .setTitle('Event Picture');

  modal.addLabelComponents(
    new LabelBuilder()
      .setLabel('Upload an image')
      .setFileUploadComponent(
        new FileUploadBuilder()
          .setCustomId('picture')
          .setRequired(true)
          .setMaxValues(1),
      ),
  );

  return modal;
}

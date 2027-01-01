const { SlashCommandBuilder, PermissionFlagsBits, InteractionContextType, MessageFlags } = require('discord.js');
const guildConfigService = require('../../services/guildConfigService');
const { isAdmin } = require('../permissions');
const { setupView } = require('../interactions/setup');
const { isFresh } = require('../quickSetup');
const { NO_PERMISSION } = require('../interactions/common');

const data = new SlashCommandBuilder()
  .setName('setup')
  .setDescription('Cài đặt bot bang hội: kênh thông báo, kênh admin, role')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .setContexts(InteractionContextType.Guild);

async function execute(interaction) {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  // the permission check first: someone who may not run /setup must not create the guild's settings row
  const current = await guildConfigService.getConfigOrDefault(interaction.guildId);
  if (!isAdmin(interaction.member, current, interaction.memberPermissions)) return interaction.editReply(NO_PERMISSION);
  const config = await guildConfigService.getOrCreateConfig(interaction.guildId);
  // a server never set up (and never through ⚡ Cài nhanh) gets the short intro instead of the full view
  const view = isFresh(config) && config.quickSetup == null ? 'intro' : null;
  return interaction.editReply(await setupView(interaction, config, undefined, view));
}

module.exports = { data, execute };

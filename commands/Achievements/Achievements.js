const { SlashCommandBuilder } = require('discord.js')

module.exports = {
  environments: [],
  data: new SlashCommandBuilder()
    .setName('achievement')
    .setDescription('Browse and manage achievements')
    .setDMPermission(false)
    .addSubcommand(s => s.setName('view').setDescription('Browse your collection and available achievements')
      .addUserOption(o => o.setName('user').setDescription('Member whose collection to view')))
    .addSubcommand(s => s.setName('create').setDescription('ADMIN: Create an achievement')
      .addStringOption(o => o.setName('name').setDescription('Achievement name').setRequired(true).setMaxLength(255))
      .addStringOption(o => o.setName('description').setDescription('Achievement description').setRequired(true))
      .addBooleanOption(o => o.setName('secret').setDescription('Hide until earned').setRequired(true)))
    .addSubcommand(s => s.setName('delete').setDescription('ADMIN: Delete an achievement'))
    .addSubcommand(s => s.setName('award').setDescription('ADMIN: Award an achievement to a member')
      .addUserOption(o => o.setName('user').setDescription('Member to award').setRequired(true)))
    .addSubcommand(s => s.setName('remove').setDescription('ADMIN: Remove an achievement from a member')
      .addUserOption(o => o.setName('user').setDescription('Member to remove from').setRequired(true)))
    .addSubcommand(s => s.setName('upload').setDescription('ADMIN: Import achievements from CSV')
      .addAttachmentOption(o => o.setName('file').setDescription('CSV with name,description,secret columns').setRequired(true))),

  async execute(interaction) {
    // Preserve the pause even when invoked directly, outside the dispatcher.
    const content = require('../../services/disabled-commands').disabledMessage('achievement')
    if (content) return interaction.reply({ content, ephemeral: true, allowedMentions: { parse: [] } })
    return require('../../services/achievements/runtime').execute(interaction)
  },
}

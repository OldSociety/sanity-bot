const path = require('node:path')
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
  AttachmentBuilder, escapeMarkdown } = require('discord.js')
const { confirmationButtons } = require('../confirmation-controls')

const mentions = { parse: [] }
function clip(value, max) {
  const text = String(value ?? '')
  // Do not leave a dangling surrogate when shortening emoji or other Unicode.
  return text.length <= max ? text : `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '')}…`
}
const safe = (value, max) => clip(escapeMarkdown(String(value ?? ''), {
  maskedLink: true, heading: true, bulletedList: true, numberedList: true,
}).replace(/@/g, '@\u200b'), max)
const row = (...components) => new ActionRowBuilder().addComponents(components)
const button = (id, label, disabled = false) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(ButtonStyle.Secondary).setDisabled(disabled)
const date = value => {
  const milliseconds = new Date(value).getTime()
  return value && Number.isFinite(milliseconds) ? `<t:${Math.floor(milliseconds / 1000)}:d>` : 'Date unavailable'
}
const sort = records => [...records].sort((a, b) => String(a.name).localeCompare(String(b.name)) || a.id - b.id)

function visibleAchievements(records, ownership, { viewerId, targetId, admin }) {
  const owned = new Map(ownership.map(a => [String(a.achievementId), a]))
  return sort(records).filter(a => !a.secret || admin || (viewerId === targetId && owned.has(String(a.id))))
    .map(a => ({ ...a, earned: owned.has(String(a.id)), awardedAt: owned.get(String(a.id))?.awardedAt }))
}

function pageOf(records, page, size) {
  const pages = Math.max(1, Math.ceil(records.length / size))
  const current = Math.max(0, Math.min(page, pages - 1))
  return { records: records.slice(current * size, (current + 1) * size), page: current, pages }
}

function thumbnail(embed, achievement) {
  if (achievement.thumbnail) {
    try {
      const url = new URL(achievement.thumbnail)
      if (['http:', 'https:'].includes(url.protocol)) { embed.setThumbnail(url.href); return [] }
    } catch { /* Fall back to the supplied local lock/unlock icon. */ }
  }
  const filename = achievement.earned ? 'unlocked.png' : 'locked.png'
  embed.setThumbnail(`attachment://${filename}`)
  return [new AttachmentBuilder(path.join(__dirname, '../../assets/achievements/preview', filename), { name: filename })]
}

function viewerPayload(records, state, target) {
  const collection = state.mode === 'collection'
  const filtered = records.filter(a => (!collection || a.earned) &&
    (state.filter === 'all' || (state.filter === 'earned' ? a.earned : !a.earned)))
  const page = pageOf(filtered, state.page, 5)
  const title = collection ? (state.self ? 'My collection' : 'Achievement collection') : 'Achievement catalogue'
  const embed = new EmbedBuilder().setColor(0x57f287).setTitle(title)
    .setDescription(`**${safe(target.globalName || target.username, 100)}**\n${records.filter(a => a.earned).length} / ${records.length} earned`)
    .setFooter({ text: `Page ${page.page + 1} of ${page.pages} • ${collection ? 'Collection' : 'Catalogue'} • ${state.filter[0].toUpperCase() + state.filter.slice(1)} • Private view` })
  for (const a of page.records) embed.addFields({
    name: `${a.earned ? '✓ Earned' : '○ Locked'} · ${safe(a.name, 180)}${a.secret ? ' · Secret' : ''}`,
    value: `${safe(a.description || 'No description provided.', 180)}${a.earned ? `\nEarned ${date(a.awardedAt)}` : ''}`,
  })
  if (!page.records.length) embed.addFields({ name: 'Nothing here yet', value: collection
    ? 'No earned achievements match this filter. Open Catalogue to explore available achievements.'
    : 'No achievements match this filter. Try All or check back later.' })
  const components = [row(button('achievement:collection', 'Collection', collection), button('achievement:catalogue', 'Catalogue', !collection)),
    row(new StringSelectMenuBuilder().setCustomId('achievement:filter').setPlaceholder('Filter achievements').addOptions(
      ['all', 'earned', 'locked'].map(value => ({ label: value[0].toUpperCase() + value.slice(1), value, default: state.filter === value })),
    ))]
  if (page.records.length) components.push(row(new StringSelectMenuBuilder().setCustomId('achievement:detail').setPlaceholder('View achievement details')
    .addOptions(page.records.map(a => ({ label: clip(a.name || 'Unnamed achievement', 100), value: String(a.id), description: clip(a.description || 'No description provided.', 100) })))))
  components.push(row(button('previous', 'Previous', page.page === 0), button('next', 'Next', page.page === page.pages - 1)))
  return { payload: { content: '', embeds: [embed], components, attachments: [], files: [], allowedMentions: mentions }, page }
}

function detailPayload(achievement) {
  const full = String(achievement.description || 'No description provided.')
  const description = safe(full, 4096)
  const embed = new EmbedBuilder().setColor(0x57f287).setTitle(safe(achievement.name, 256))
    .setDescription(description).addFields({ name: achievement.earned ? 'Earned' : 'Locked', value: achievement.earned ? date(achievement.awardedAt) : 'Not earned yet.' })
    .setFooter({ text: `${achievement.secret ? 'Secret achievement • ' : ''}Private view` })
  const files = thumbnail(embed, achievement)
  if (safe(full, Number.MAX_SAFE_INTEGER).length > 4096) files.push(new AttachmentBuilder(Buffer.from(full, 'utf8'), { name: 'achievement-description.txt' }))
  return { content: '', embeds: [embed], components: [row(button('achievement:back', 'Back'))], attachments: [], files, allowedMentions: mentions }
}

function pickerPayload(records, action, target, pageIndex) {
  const page = pageOf(sort(records), pageIndex, 25)
  const embed = new EmbedBuilder().setColor(0x57f287).setTitle(`${action[0].toUpperCase() + action.slice(1)} achievement`)
    .setDescription(target ? `Select an achievement to ${action} ${action === 'award' ? 'to' : 'from'} **${safe(target.username, 100)}**.` : 'Select an achievement to delete.')
    .setFooter({ text: `Page ${page.page + 1} of ${page.pages} • ${records.length} available` })
  const components = []
  if (page.records.length) components.push(row(new StringSelectMenuBuilder().setCustomId(action === 'delete' ? 'select-delete-achievement' : 'select-achievement')
    .setPlaceholder('Select an achievement').addOptions(page.records.map(a => ({ label: clip(a.name || 'Unnamed achievement', 100),
      value: String(a.id), description: clip(a.description || 'No description provided.', 100) })))))
  else embed.setDescription('No achievements available for this action.')
  if (page.pages > 1) components.push(row(button('prev_page', 'Previous', page.page === 0), button('next_page', 'Next', page.page === page.pages - 1)))
  return { payload: { content: '', embeds: [embed], components, allowedMentions: mentions }, page }
}

function confirmationPayload(action, achievement, target) {
  const controls = action === 'delete' ? confirmationButtons('confirm-delete', 'cancel-delete')
    : confirmationButtons('confirm-achievement', 'cancel-achievement')
  return { content: `${action[0].toUpperCase() + action.slice(1)} **${safe(achievement.name, 255)}**${target ? ` ${action === 'award' ? 'to' : 'from'} **${safe(target.username, 100)}**` : ''}?`,
    embeds: [], components: [row(...controls)], allowedMentions: mentions }
}

function awardAnnouncement(achievement, target, result) {
  return { embeds: [new EmbedBuilder().setColor(0x00ff00)
    .setDescription(`✅ ${achievement.secret ? 'Secret Achievement' : 'Achievement'} **${safe(achievement.name, 255)}** awarded to **${safe(target.username, 100)}**.\n\n*${safe(achievement.description, 2000)}*`)
    .addFields({ name: 'Bank', value: `${result.before} → ${result.bank}`, inline: true })], allowedMentions: mentions }
}

module.exports = { mentions, clip, safe, visibleAchievements, viewerPayload, detailPayload, pickerPayload, confirmationPayload, awardAnnouncement }

const path = require('node:path')
const { EmbedBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ActionRowBuilder } = require('discord.js')
const { progressBar } = require('../../achievement-progress')
const R = require('./rules')
const { face } = require('./throw-rules')
const button = (id, label, style = ButtonStyle.Primary) => new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style)
const accuracy = s => s.throws ? `${(100 * s.hits / s.throws).toFixed(1)}%` : '0.0%'
function render(receipt, userId, emojis = {}) {
  const { player: p, action } = receipt, s = p.state, c = R.config
  const embed = new EmbedBuilder().setColor(0x9dd6ee).setTitle('❄️ Snowball Fight')
    .setAuthor({ name: 'Winter Wars • Snowball Fight' })
    .setFooter({ text: `Available: ${p.buttons}🍬 · ${face(s)}` })
  const payload = { embeds: [embed], components: [], allowedMentions: { parse: [] } }
  let description = receipt.message || ''
  const progress = (value, target) => `\`${Math.min(value, target)}/${target}\` ${progressBar(value, target, emojis)} ${Math.min(100, Math.round(100 * value / target))}%`
  const control = value => `sf:${userId}:${value}`
  if (action === 'stats' || action === 'start') {
    embed.addFields(
      { name: 'Throws', value: `${s.throws} total • ${s.hits} hits • ${s.throws - s.hits} misses\nAccuracy ${accuracy(s)} • Times hit ${s.timesHit} • Server hit rank #${receipt.rank}` },
      { name: 'Progress', value: `Hit streak ${s.streak} • Best ${s.bestStreak}\nPvP Candy Canes earned ${s.pvpRewards}\nCharacter victories ${s.wins} • Badges ${s.badges}/${c.skins.length}\nAchievements ${R.achievements.filter(a => s.achievements.includes(a.id)).length}/${R.achievements.length}` },
      { name: 'Profile', value: `Badge: ${c.skins.find(ch => ch.id === s.equipped)?.name || 'None equipped'}${s.snowflake ? ' • ❄️ Snowflake decoration' : ''}` })
    const equipped = c.skins.find(ch => ch.id === s.equipped)
    if (equipped?.asset) {
      payload.files = [new AttachmentBuilder(path.join(__dirname, '../../../assets/badges/Winter', equipped.asset), { name: equipped.asset })]
      embed.setThumbnail(`attachment://${equipped.asset}`)
    }
  }
  if (['quests', 'claim'].includes(action)) {
    embed.setTitle('❄️ Daily Quests')
    for (const q of s.daily.quests) {
      const value = s.daily.counters[q.counter] || 0, claimed = receipt.claimed.includes(q.id)
      embed.addFields({ name: `${q.label} • ${q.reward}🍬`, value: `${progress(value, q.target)}\n${claimed ? 'Claimed' : value >= q.target ? 'Ready to claim' : 'In progress'}` })
    }
    payload.components.push(new ActionRowBuilder().addComponents(button(control('claim'), 'Claim rewards')))
    description += `\nResets <t:${Math.floor(receipt.resetAt / 1000)}:R>.`
  }
  if (action === 'achievements') {
    embed.setTitle('🏅 Achievements')
    for (const a of R.achievements) embed.addFields({ name: `${s.achievements.includes(a.id) ? '✅' : s[a.counter] ? '🔹' : '🔒'} ${a.name}`,
      value: `${a.counter}: ${progress(s[a.counter] || 0, a.target)} • ${c.achievementReward}🍬 once` })
  }
  if (action === 'collection') {
    embed.setTitle('🏅 Winter Wars Collection')
    for (const ch of c.skins) {
      const marks = receipt.marks.find(m => m.characterId === ch.id)?.marks || 0
      const owned = receipt.owned.includes(R.badgeId(ch.id))
      embed.addFields({ name: `${owned ? '🏅' : '🔒'} Winter Wars ${ch.name}${s.equipped === ch.id ? ' • Equipped' : ''}`,
        value: `${progress(marks, c.combat.badgeVictories)}${!c.characters.find(character => character.id === ch.id)?.enabled ? '\nEncounter awaiting testing.' : ''}` })
    }
    description = `${s.badges}/${c.skins.length} collected. Earn one mark per character per UTC day. Three marks unlock a badge.\nUse /snowball-fight choose to equip an unlocked badge.`
  }
  if (action === 'shop') {
    embed.setTitle('🧵 Winter Shop')
    for (const item of c.items) embed.addFields({ name: `${item.name} • ${item.price}🍬`, value: item.description })
    payload.components.push(new ActionRowBuilder().addComponents(...c.items.map(item => button(control(`buy:${item.id}`), `Buy ${item.name}`))))
    description = 'Spend 🍬 on supplies and cosmetics.'
  }
  if (action === 'item-info') {
    const item = c.items.find(item => item.id === receipt.itemId)
    embed.setTitle(item.name)
    description = `${item.description}\nCategory: ${item.category}\nPrice: ${item.price} Candy Canes\nOwned: ${s[item.id] || 0}\n${item.tradable ? 'Giftable to participating members, subject to inventory space.' : 'Cannot be gifted.'}`
  }
  if (action === 'leaderboard') {
    embed.setTitle(`🏆 ${receipt.metric} • Page ${receipt.page}`)
    description = receipt.leaders.map((row, i) => `${(receipt.page - 1) * 10 + i + 1}. <@${row.userId}> — ${receipt.metric === 'accuracy' ? `${Number(row.score).toFixed(1)}%` : row.score}`).join('\n') || 'No qualifying players yet.'
    if (receipt.metric === 'accuracy') description += `\nMinimum ${c.pvp.accuracyMinimum} throws.`
    const controls = []
    if (receipt.page > 1) controls.push(button(control(`leaders:${receipt.metric}:${receipt.page - 1}`), 'Previous'))
    if (receipt.leaders.length === 10 && receipt.page < 10000) controls.push(button(control(`leaders:${receipt.metric}:${receipt.page + 1}`), 'Next'))
    if (controls.length) payload.components.push(new ActionRowBuilder().addComponents(...controls))
  }
  if (receipt.battle) {
    const b = receipt.battle
    embed.setTitle(`❄️ Winter Wars ${b.character.name}${b.outcome ? ` • ${b.outcome}` : ''}`)
    embed.addFields({ name: 'Encounter', value: `You: ${b.hp}/${b.rules.playerHp} HP • ${b.character.name}: ${b.enemyHp}/${b.character.hp} HP\nTurns: ${b.rounds}/${b.rules.maxRounds}\nCocoa: ${s.cocoa} owned • ${b.heals}/${b.rules.maxHeals} used` })
    if (!b.outcome) {
      const key = `battle:${b.id}:${b.revision}`
      payload.components.push(new ActionRowBuilder().addComponents(
        button(control(`${key}:attack`), 'Throw snowball'),
        button(control(`${key}:heal`), 'Drink cocoa', ButtonStyle.Secondary).setDisabled(s.cocoa < 1 || b.hp >= b.rules.playerHp || b.heals >= b.rules.maxHeals),
        button(control(`${key}:retreat`), 'Cancel', ButtonStyle.Danger)))
      description += `\nExpires <t:${Math.floor(b.expiresAt / 1000)}:R>. Reopen /snowball-fight fight to resume.`
    }
    const filename = c.skins.find(skin => skin.id === b.character.id)?.asset
    if (filename) {
      payload.files = [new AttachmentBuilder(path.join(__dirname, '../../../assets/badges/Winter', filename), { name: filename })]
      embed.setThumbnail(`attachment://${filename}`)
    }
  }
  if (action === 'news') description = 'Throw snowballs, complete quests, and earn Winter Wars badges. Hendrix, Kylax and Azulis encounters are available. Requia’s encounter is awaiting testing.'
  if (action === 'help') description = '**Profile:** stats. Your first command opens it automatically.\n**Supplies:** daily, shop\n**Play:** throw at a member or fight a character. Bot targets are available for development testing.\n**Progress:** quests → claim; achievements award automatically. Three victories on separate UTC days unlock a Winter Wars badge. Use collection → choose to equip it.\n**More:** leaderboard, item-info, news\nOn a hit, pick a number for extra 🍬. Use Throw! to keep playing.'
  if (receipt.game) {
    const game = receipt.game
    if (game.phase === 'pick') {
      embed.setDescription('Pick a number!')
      payload.components = [new ActionRowBuilder().addComponents(...game.order.map(value =>
        button(control('pick:' + game.id + ':' + value), String(value))))]
    } else if (game.phase === 'ready') {
      payload.components = [new ActionRowBuilder().addComponents(button(control('throw:' + game.id), 'Throw!'))]
    } else payload.components = []
  }
  if (action === 'daily') description += `\nNext reset <t:${Math.floor(receipt.resetAt / 1000)}:F>.`
  if (description) embed.setDescription(description.trim())
  if (receipt.notices.length) embed.addFields({ name: 'Milestones', value: receipt.notices.join('\n') })
  if (receipt.unlocked) {
    const ch = c.skins.find(ch => ch.id === receipt.unlocked)
    payload.embeds.push(new EmbedBuilder().setColor(0x57f287).setTitle(`🏅 Winter Wars ${ch.name} Badge Unlocked!`)
      .setDescription('Added to your permanent collection. Equip it with /snowball-fight choose.').setThumbnail(`attachment://${ch.asset}`))
  }
  return payload
}
module.exports = { render, accuracy }

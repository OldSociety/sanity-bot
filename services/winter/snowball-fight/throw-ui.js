const { randomUUID } = require('node:crypto')
const { GameError } = require('./store')
const { render } = require('./presentation')
const config = require('../../../config/winter/snowball-fight.json')
function createThrowUI({ getStore, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, logger = console }) {
  const entries = new Map(), queues = new Map()
  const key = (guildId, userId) => `${guildId}:${userId}`
  function run(guildId, userId, work) {
    const id = key(guildId, userId), previous = queues.get(id) || Promise.resolve()
    const pending = previous.catch(() => {}).then(work)
    queues.set(id, pending)
    pending.finally(() => { if (queues.get(id) === pending) queues.delete(id) }).catch(() => {})
    return pending
  }
  function reserve(guildId, userId, input) {
    const entry = entries.get(key(guildId, userId))
    if (!entry || entry.game.id !== input.gameId) return
    if (entry.claimed) throw new GameError('Your throw is already processing.')
    if (input.action === 'repeat-throw' && now() >= entry.game.deadline) throw new GameError('That Throw! button expired. Use /snowball-fight throw.')
    entry.claimed = true
    clearTimer(entry.timer)
  }
  const execute = (entry, action, extra = {}) => getStore().execute({ guildId: entry.guildId, userId: entry.userId,
    interactionId: `throw-ui:${randomUUID()}`, action, gameId: entry.game.id, ...extra })
  async function display(entry, receipt) {
    const id = key(entry.guildId, entry.userId), previous = entries.get(id)
    // Check identity before editing an older receipt's message: a duplicate
    // Discord packet must never clear the controls of a newer throw.
    const current = await execute(entry, 'show-throw')
    if (previous) {
      clearTimer(previous.timer)
      if (previous.game.id !== receipt.game.id) await previous.edit({ components: [] }).catch(() => {})
    }
    // Read the committed current state so duplicate receipts cannot restore old controls.
    current.notices = [...new Set([...receipt.notices, ...current.notices])]
    const message = await entry.edit(render(current, entry.userId, entry.emojis))
    entry.game = current.game
    if (entry.game.phase === 'closed') { entries.delete(id); return current }
    const visibleAt = now()
    entry.claimed = false
    entry.game.deadline ||= visibleAt + (entry.game.phase === 'pick' ? config.throwGame.pickMs : config.throwGame.repeatMs)
    entries.set(id, entry)
    const armed = await execute(entry, 'arm-throw', { visibleAt, delivery: message?.id
      ? { channelId: message.channelId || entry.channelId, messageId: message.id } : undefined })
    entry.game = armed.game
    const expectedPhase = entry.game.phase
    entry.timer = setTimer(() => {
      if (entries.get(id) !== entry || entry.claimed || entry.game.phase !== expectedPhase) return
      entry.claimed = true
      return run(entry.guildId, entry.userId, async () => {
        if (entries.get(id) !== entry) return
        const result = await execute(entry, expectedPhase === 'pick' ? 'resolve-throw' : 'expire-throw', { choice: 0 })
        await display(entry, result)
      }).catch(error => { if (entries.get(id) === entry) entries.delete(id); logger.error('Snowball throw delivery unavailable:', error.message) })
    }, Math.max(0, entry.game.deadline - now()))
    entry.timer?.unref?.()
    return armed
  }
  async function show(interaction, receipt, emojis) {
    if (!receipt.game) return interaction.editReply(render(receipt, interaction.user.id, emojis))
    const entry = { guildId: interaction.guildId, userId: interaction.user.id, game: receipt.game, channelId: interaction.channelId,
      emojis, edit: payload => interaction.editReply(payload) }
    return display(entry, receipt)
  }
  async function start(client) {
    for (const saved of await getStore().prompts()) {
      if (saved.guildId !== config.guildId || !saved.game.delivery) continue
      try {
        const channel = await client.channels.fetch(saved.game.delivery.channelId)
        if (channel?.guildId !== saved.guildId) continue
        const message = await channel.messages.fetch(saved.game.delivery.messageId)
        if (message.author.id !== client.user.id) continue
        const entry = { ...saved, channelId: channel.id, emojis: {}, edit: payload => message.edit(payload) }
        await run(saved.guildId, saved.userId, async () => display(entry, await execute(entry, 'show-throw')))
      } catch (error) { logger.error('Snowball throw recovery unavailable:', error.message) }
    }
  }
  function stop() { for (const entry of entries.values()) clearTimer(entry.timer); entries.clear() }
  async function restore(guildId, userId, gameId) {
    const entry = entries.get(key(guildId, userId))
    if (entry?.game.id === gameId) await display(entry, await execute(entry, 'show-throw'))
  }
  return { run, reserve, show, start, stop, restore }
}
module.exports = { createThrowUI }

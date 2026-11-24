const { isBotAdmin } = require('../../utils/botAdmin')
const { withBotTests } = require('../command-channels')
const ui = require('./presentation')
const { validateAchievement, downloadCsv, parseCsv } = require('./csv')

function canManage(interaction, env = process.env) {
  return isBotAdmin(interaction, env) && withBotTests([
    env.BOTTESTCHANNELID, env.MODERATORCHANNELID, env.HELLBOUNDCHANNELID,
  ], { guildId: interaction.guildId, environment: env.NODE_ENV }).includes(interaction.channelId || interaction.channel?.id)
}

const terminal = content => ({ content, embeds: [], components: [], attachments: [], files: [], allowedMentions: ui.mentions })

// One collector on one reply, with acknowledgement before any state or DB change.
function startSession(interaction, message, ids, handler, logger) {
  let active = true
  let busy = false
  const collector = message.createMessageComponentCollector({
    filter: i => i.user.id === interaction.user.id && i.message?.id === message.id && ids.includes(i.customId),
    time: 60000,
  })
  const session = {
    get active() { return active },
    async render(payload) { if (active) await interaction.editReply(payload) },
    async finish(content) {
      active = false
      collector.stop('completed')
      await interaction.editReply(terminal(content))
    },
    confirmation() { if (active) collector.resetTimer({ time: 30000 }) },
  }
  collector.on('collect', async i => {
    if (!active || busy) {
      try { await i.reply({ content: 'This action is already being handled or has expired.', ephemeral: true, allowedMentions: ui.mentions }) }
      catch (error) { logger.warn('Achievement busy acknowledgement failed:', error) }
      return
    }
    busy = true
    try {
      await i.deferUpdate()
      if (active) await handler(i, session)
    } catch (error) {
      logger.warn('Achievement interaction failed:', error)
      // A failed acknowledgement must not advance state or perform a mutation.
      if (i.deferred || i.replied) {
        try { await session.finish('The achievement action could not be completed. Please try again.') }
        catch (editError) { logger.warn('Achievement error reply failed:', editError) }
      }
    } finally { busy = false }
  })
  collector.on('end', () => {
    if (!active) return
    active = false
    interaction.editReply({ components: [] }).catch(error => logger.warn('Achievement expiry cleanup failed:', error))
  })
  return session
}

async function browse(interaction, store, env, logger) {
  const target = interaction.options.getUser('user') || interaction.user
  const state = { mode: 'collection', filter: 'all', page: 0, self: target.id === interaction.user.id }
  let detail = null
  let displayed = new Set()
  const load = async () => ui.visibleAchievements(await store.list(), await store.owned(target.id), {
    viewerId: interaction.user.id, targetId: target.id, admin: isBotAdmin(interaction, env),
  })
  const screen = records => {
    const rendered = ui.viewerPayload(records, state, target)
    state.page = rendered.page.page
    displayed = new Set(rendered.page.records.map(a => String(a.id)))
    return rendered.payload
  }
  const message = await interaction.editReply(screen(await load()))
  return startSession(interaction, message, ['achievement:collection', 'achievement:catalogue', 'achievement:filter',
    'achievement:detail', 'achievement:back', 'previous', 'next'], async (i, session) => {
    // Reload and filter before resolving even forged/stale detail selections.
    const records = await load()
    if (!session.active) return
    if (i.customId === 'achievement:detail' && detail === null) {
      const id = i.values?.[0]
      const selected = displayed.has(id) && records.find(a => String(a.id) === id)
      if (!selected) return session.finish('That achievement is no longer available. Open the command again.')
      detail = id
      return session.render(ui.detailPayload(selected))
    }
    if (i.customId === 'achievement:back') detail = null
    else if (detail !== null) {
      const selected = records.find(a => String(a.id) === detail)
      return selected ? session.render(ui.detailPayload(selected)) : session.finish('That achievement is no longer available.')
    } else if (i.customId === 'achievement:collection' || i.customId === 'achievement:catalogue') {
      state.mode = i.customId.split(':')[1]
      state.page = 0
    } else if (i.customId === 'achievement:filter') {
      if (!['all', 'earned', 'locked'].includes(i.values?.[0])) return
      state.filter = i.values[0]
      state.page = 0
    } else if (i.customId === 'previous') state.page--
    else if (i.customId === 'next') state.page++
    await session.render(screen(records))
  }, logger)
}

async function manage(interaction, action, store, env, logger) {
  const target = action === 'delete' ? null : interaction.options.getUser('user')
  if (action !== 'delete' && !target) return interaction.editReply(terminal('Select a member for this action.'))
  if (target && !await store.userExists(target.id)) return interaction.editReply(terminal('User not found.'))
  let page = 0
  let selectedId = null
  let displayed = new Set()
  const load = async () => {
    const records = await store.list()
    if (action !== 'remove') return records
    const owned = new Set((await store.owned(target.id)).map(a => String(a.achievementId)))
    return records.filter(a => owned.has(String(a.id)))
  }
  const screen = records => {
    const rendered = ui.pickerPayload(records, action, target, page)
    page = rendered.page.page
    displayed = new Set(rendered.page.records.map(a => String(a.id)))
    return rendered.payload
  }
  const initial = await load()
  if (!initial.length) return interaction.editReply(terminal('No achievements available for this action.'))
  const message = await interaction.editReply(screen(initial))
  const selectId = action === 'delete' ? 'select-delete-achievement' : 'select-achievement'
  const confirmId = action === 'delete' ? 'confirm-delete' : 'confirm-achievement'
  const cancelId = action === 'delete' ? 'cancel-delete' : 'cancel-achievement'
  return startSession(interaction, message, [selectId, confirmId, cancelId, 'prev_page', 'next_page'], async (i, session) => {
    if (!canManage(i, env)) return session.finish('You no longer have permission to manage achievements here.')
    if (i.customId === cancelId && selectedId !== null) return session.finish('Action cancelled.')
    if (i.customId === confirmId && selectedId !== null) {
      const achievement = await store.find(selectedId)
      if (!session.active) return
      if (!achievement) return session.finish('That achievement no longer exists.')
      if (target && !await store.userExists(target.id)) return session.finish('User not found.')
      // Check again after asynchronous reads, immediately before the mutation.
      if (!session.active) return
      if (!canManage(i, env)) return session.finish('You no longer have permission to manage achievements here.')
      if (action === 'delete') {
        const count = await store.delete(selectedId)
        return session.finish(count ? 'Achievement deleted.' : 'That achievement no longer exists.')
      }
      if (action === 'remove') {
        const count = await store.remove(target.id, selectedId)
        return session.finish(count ? 'Achievement removed. Bank balance unchanged.' : 'This member no longer owns that achievement.')
      }
      const result = await store.award(target.id, achievement)
      if (result.missing) return session.finish('That achievement no longer exists.')
      if (!result.awarded) return session.finish('This member already owns that achievement. No additional credit was awarded.')
      // Ownership/credit are already committed. A send failure must never retry the award.
      try { await interaction.channel.send(ui.awardAnnouncement(achievement, target, result)) }
      catch (error) {
        logger.warn('Achievement announcement failed after award:', error)
        return session.finish('Achievement awarded, but the public announcement could not be sent. Do not repeat the award.')
      }
      return session.finish(`Achievement awarded. Bank: ${result.before} → ${result.bank}.`)
    }
    if (selectedId !== null) return
    if (i.customId === selectId) {
      const value = i.values?.[0]
      const id = Number(value)
      if (!displayed.has(value) || !Number.isSafeInteger(id) || id < 1) return session.finish('That selection is no longer available.')
      const achievement = await store.find(id)
      if (!session.active) return
      if (!achievement) return session.finish('That achievement no longer exists.')
      if (action === 'remove' && !(await store.owned(target.id)).some(a => String(a.achievementId) === value)) return session.finish('This member no longer owns that achievement.')
      if (!session.active) return
      if (!canManage(i, env)) return session.finish('You no longer have permission to manage achievements here.')
      selectedId = id
      session.confirmation()
      return session.render(ui.confirmationPayload(action, achievement, target))
    }
    if (i.customId === 'prev_page') page--
    else if (i.customId === 'next_page') page++
    else return
    await session.render(screen(await load()))
  }, logger)
}

// Internal active entry point: the public command retains its independent pause.
async function execute(interaction, { store, env = process.env, logger = console, fetcher } = {}) {
  if (!interaction.guildId) return interaction.reply({ content: 'Use achievements in a server.', ephemeral: true, allowedMentions: ui.mentions })
  const action = interaction.options.getSubcommand()
  if (!['view', 'create', 'upload', 'delete', 'award', 'remove'].includes(action)) return interaction.reply({ content: 'Unknown achievement action.', ephemeral: true, allowedMentions: ui.mentions })
  if (action !== 'view' && !canManage(interaction, env)) return interaction.reply({
    content: 'Only the configured bot administrator can manage achievements in an allowed channel.', ephemeral: true, allowedMentions: ui.mentions,
  })
  await interaction.deferReply({ ephemeral: true })
  try {
    store ||= require('./store').createStore()
    if (action === 'view') return await browse(interaction, store, env, logger)
    if (['delete', 'award', 'remove'].includes(action)) return await manage(interaction, action, store, env, logger)
    if (action === 'create') {
      let input
      try { input = validateAchievement({ name: interaction.options.getString('name'), description: interaction.options.getString('description'), secret: interaction.options.getBoolean('secret') }) }
      catch (error) { return interaction.editReply(terminal(`Invalid achievement: ${ui.safe(error.message, 500)}`)) }
      if (!canManage(interaction, env)) return interaction.editReply(terminal('You no longer have permission to manage achievements here.'))
      const created = await store.create(input)
      return interaction.editReply(terminal(created ? 'Achievement created.' : 'An achievement with that name already exists.'))
    }
    let rows
    try { rows = parseCsv(await downloadCsv(interaction.options.getAttachment('file'), fetcher)) }
    catch (error) { return interaction.editReply(terminal(`Import rejected: ${ui.safe(error.message, 1000)}`)) }
    if (!canManage(interaction, env)) return interaction.editReply(terminal('You no longer have permission to manage achievements here.'))
    const result = await store.import(rows)
    return interaction.editReply(terminal(`Import complete: ${result.created} created, ${result.skipped} duplicate names skipped.`))
  } catch (error) {
    logger.warn('Achievement command failed:', error)
    return interaction.editReply(terminal('The achievement action could not be completed. Please try again.'))
  }
}

module.exports = { execute, canManage }

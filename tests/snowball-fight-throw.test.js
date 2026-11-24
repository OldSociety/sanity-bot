const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Sequelize } = require('sequelize')
const { createStore } = require('../services/winter/snowball-fight/store')
const { createHandler } = require('../services/winter/snowball-fight/runtime')
const T = require('../services/winter/snowball-fight/throw-rules')
const config = require('../config/winter/snowball-fight.json')

async function setup(t) {
  const db = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
  t.after(() => db.close())
  let now = 1000000, id = 0, random = 0
  const timers = [], outputs = [], replies = [], errors = []
  const clock = () => now
  const setTimer = (fn, ms) => { const timer = { fn, due: now + ms, active: true, unref() {} }; timers.push(timer); return timer }
  const clearTimer = timer => { if (timer) timer.active = false }
  const store = createStore({ sequelize: db, clock, random: () => random, seed: () => 1,
    shuffle: () => [4, 1, 5, 2, 3], allowBotTargets: true })
  const run = (action, extra = {}) => store.execute({ guildId: 'g', userId: 'p', interactionId: `test-${++id}`, action, ...extra })
  await run('stats'); await run('stats', { userId: 'q' })
  const latest = () => outputs.at(-1)
  const plain = payload => ({ ...payload, embeds: payload.embeds?.map(e => e.toJSON()), components: payload.components?.map(e => e.toJSON()) })
  const edit = async payload => { outputs.push(plain(payload)); return { id: 'message', channelId: 'channel' } }
  function interaction(customId, extra = {}) {
    return { guildId: 'g', channelId: 'channel', user: { id: 'p' }, id: `discord-${++id}`,
      guild: { members: { fetch: async id => ({ id }) } }, isButton: () => Boolean(customId), customId,
      options: customId ? undefined : { getSubcommand: () => 'throw', getString: () => null, getInteger: () => null,
        getUser: () => ({ id: 'q', bot: false }), getMember: () => ({ id: 'q' }) },
      deferUpdate: async function() { this.deferred = true }, deferReply: async function() { this.deferred = true },
      reply: async value => replies.push(value), followUp: async value => replies.push(value), editReply: edit, ...extra }
  }
  const makeHandler = () => createHandler({ getStore: () => store, authorize: () => null, clock, setTimer, clearTimer,
    logger: { error: (...value) => errors.push(value.join(' ')) } })
  const handler = makeHandler()
  t.after(() => handler.stop())
  async function advance(ms) {
    now += ms
    for (;;) {
      const due = timers.filter(t => t.active && t.due <= now).sort((a, b) => a.due - b.due)[0]
      if (!due) break
      due.active = false
      await due.fn()
    }
  }
  const controls = () => latest().components?.flatMap(r => r.components) || []
  const pick = value => controls().find(b => b.label === String(value)).custom_id
  return { db, store, run, handler, makeHandler, interaction, edit, outputs, latest, controls, pick, replies, errors,
    advance, clock, setClock: value => { now = value }, random: value => { random = value } }
}

test('unlimited throws use hidden 60-to-45 accuracy; only hits tire the player', async t => {
  const f = await setup(t)
  f.random(.599)
  let hit = await f.run('throw', { targetId: 'q' })
  assert.equal(hit.game.hit, true)
  assert.equal(hit.player.state.exhaustion.loss, 1)
  await f.run('arm-throw', { gameId: hit.game.id })
  await f.run('resolve-throw', { gameId: hit.game.id, choice: 5, choiceAt: f.clock() })
  f.random(.59)
  const miss = await f.run('throw', { targetId: 'q' })
  assert.equal(miss.game.hit, false)
  assert.equal(miss.player.state.exhaustion.loss, 1)
  assert.equal(miss.player.state.throws, 2)
  assert.equal(miss.player.snowballs, 0)
  f.random(0)
  for (let i = 0; i < 20; i++) {
    hit = await f.run('throw', { targetId: 'q' })
    await f.run('arm-throw', { gameId: hit.game.id })
    await f.run('resolve-throw', { gameId: hit.game.id, choice: 5, choiceAt: f.clock() })
  }
  const stats = await f.run('stats')
  assert.equal(stats.player.state.exhaustion.loss, 15)
  assert.equal(stats.player.state.pvpRewards, 126)
  assert.equal((await f.db.query("SELECT COUNT(*) AS count FROM SnowFightLedger WHERE resource='snowballs'"))[0][0].count, 0)
})

test('fatigue recovers one point per elapsed minute, including partial minutes and offline time', () => {
  const state = {}
  T.tire(state, 0, config.throwGame)
  for (let i = 0; i < 14; i++) T.tire(state, 30000, config.throwGame)
  assert.equal(T.recover(state, 59999, config.throwGame), 45)
  assert.equal(T.recover(state, 60000, config.throwGame), 46)
  assert.equal(T.recover(state, 119999, config.throwGame), 46)
  assert.equal(T.recover(state, 120000, config.throwGame), 47)
  assert.equal(T.recover(state, 10000000, config.throwGame), 60)
  for (const [loss, emoji] of [[0, '🙂'], [4, '🙂'], [5, '😶'], [9, '😶'], [10, '😫'], [15, '😫']])
    assert.equal(T.face({ exhaustion: { loss } }), emoji)
})

test('a hit immediately shows five shuffled buttons; pick 5 earns six candy and swaps to blue Throw!', async t => {
  const f = await setup(t)
  await f.handler(f.interaction())
  assert.deepEqual(f.controls().map(b => b.label), ['4', '1', '5', '2', '3'])
  assert.equal(f.latest().embeds[0].description, 'Pick a number!')
  assert(!f.latest().embeds[0].footer.text.includes('⚪'))
  const button = f.pick(5)
  await f.handler(f.interaction(button))
  assert.match(f.latest().embeds[0].description, /hit <@q>! \+6🍬/)
  assert.deepEqual(f.controls().map(b => [b.label, b.style]), [['Throw!', 1]])
  assert.equal((await f.run('stats')).player.state.pvpRewards, 6)
})

test('1.5-second timeout grants base candy; 20-second shortcut is actually removed', async t => {
  const f = await setup(t)
  await f.handler(f.interaction())
  await f.advance(1499)
  assert.equal(f.controls().length, 5)
  await f.advance(1)
  assert.match(f.latest().embeds[0].description, /\+1🍬/)
  assert.equal(f.controls()[0].label, 'Throw!')
  const old = f.controls()[0].custom_id
  await f.advance(19999)
  assert.equal(f.controls().length, 1)
  await f.advance(1)
  assert.equal(f.controls().length, 0)
  await f.handler(f.interaction(old))
  assert.equal((await f.run('stats')).player.state.throws, 1)
  assert(f.replies.some(reply => /expired/.test(reply.content)))
})

test('miss gives no candy and Throw! targets the same member without slash commands', async t => {
  const f = await setup(t)
  f.random(.9)
  await f.handler(f.interaction())
  assert.match(f.latest().embeds[0].description, /missed <@q>.*0🍬/)
  assert.equal(f.controls()[0].label, 'Throw!')
  const shortcut = f.controls()[0].custom_id
  f.random(0)
  await f.handler(f.interaction(shortcut))
  assert.equal(f.controls().length, 5)
  const state = await f.store.throwState('g', 'p')
  assert.equal(state.targetId, 'q')
  assert.equal((await f.run('stats')).player.state.throws, 2)
})

test('a duplicate old slash receipt never removes the controls of a newer shortcut throw', async t => {
  const f = await setup(t)
  f.random(.9)
  const original = f.interaction()
  await f.handler(original)
  const shortcut = f.controls()[0].custom_id
  f.random(0)
  await f.handler(f.interaction(shortcut))
  const current = f.controls().map(b => b.custom_id)
  await f.handler(original)
  assert.deepEqual(f.controls().map(b => b.custom_id), current)
  assert.equal((await f.run('stats')).player.state.throws, 2)
  await f.advance(1500)
  assert.match(f.latest().embeds[0].description, /\+1🍬/)
})

test('an in-time click survives a slow Discord acknowledgement and rejects double-clicks', async t => {
  const f = await setup(t)
  await f.handler(f.interaction())
  await f.advance(1499)
  const button = f.pick(5)
  let acknowledge
  const waiting = new Promise(resolve => { acknowledge = resolve })
  const first = f.handler(f.interaction(button, { deferUpdate: () => waiting }))
  await f.handler(f.interaction(button))
  assert(f.replies.some(reply => /already processing/.test(reply.content)))
  await f.advance(1000)
  acknowledge()
  await first
  assert.equal((await f.run('stats')).player.state.pvpRewards, 6)
})

test('deadline is measured from successful delivery, not database computation', async t => {
  const f = await setup(t)
  let first = true
  await f.handler(f.interaction(undefined, { editReply: async payload => {
    if (first) { first = false; f.setClock(f.clock() + 3000) }
    return f.edit(payload)
  } }))
  await f.advance(1499)
  assert.equal(f.controls().length, 5)
  await f.advance(1)
  assert.match(f.latest().embeds[0].description, /\+1🍬/)
})

test('late picks and duplicate receipts cannot grant bonus or duplicate base candy', async t => {
  const f = await setup(t)
  const result = await f.run('throw', { targetId: 'q' })
  await f.run('arm-throw', { gameId: result.game.id })
  f.setClock(f.clock() + 1500)
  const request = { guildId: 'g', userId: 'p', action: 'resolve-throw', interactionId: 'duplicate', gameId: result.game.id, choice: 5, choiceAt: f.clock() }
  const a = await f.store.execute(request), b = await f.store.execute(request)
  assert.equal(a.game.reward, 1); assert.equal(b.replayed, true)
  assert.equal((await f.run('stats')).player.state.pvpRewards, 1)
  assert.equal((await f.db.query("SELECT COUNT(*) AS count FROM SnowFightLedger WHERE reason='pvp-hit'"))[0][0].count, 1)
})

test('restart recovery edits the existing message and expires overdue controls without another reward', async t => {
  const f = await setup(t)
  await f.handler(f.interaction())
  f.handler.stop()
  await f.advance(3000)
  const restarted = f.makeHandler()
  t.after(() => restarted.stop())
  // Use the configured development guild for the recovery allowlist.
  await f.db.query('UPDATE SnowFightPlayers SET guildId=$guild', { bind: { guild: config.guildId } })
  await f.db.query('UPDATE SnowFightThrows SET guildId=$guild', { bind: { guild: config.guildId } })
  await restarted.start({ user: { id: 'bot' }, channels: { fetch: async () => ({ id: 'channel', guildId: config.guildId,
    messages: { fetch: async () => ({ author: { id: 'bot' }, edit: f.edit }) } }) } })
  assert.match(f.latest().embeds[0].description, /\+1🍬/)
  await f.advance(18500)
  assert.equal(f.controls().length, 0)
  assert.equal((await f.run('stats', { guildId: config.guildId })).player.state.pvpRewards, 1)
})

test('removed inventory has no command/shop/gift dependency and footer never exposes hidden odds', async t => {
  const f = await setup(t)
  const command = require('../commands/Winter/SnowballFight').data.toJSON()
  assert(!command.options.some(o => ['collect', 'gift', 'start'].includes(o.name)))
  assert(!config.items.some(item => item.id === 'snowballs'))
  await assert.rejects(f.run('collect'), /Unknown/)
  await assert.rejects(f.run('gift'), /Unknown/)
  const fight = await f.run('fight', { characterId: 'hen' })
  assert.equal(fight.player.snowballs, 0)
  const attack = await f.run('attack', { battleId: fight.battle.id, revision: 0 })
  assert.equal(attack.player.snowballs, 0)
  await f.handler(f.interaction())
  const text = JSON.stringify(f.latest())
  assert(!/60%|45%|1%|snowballs available|Snowballs used/i.test(text))
  assert.match(f.latest().embeds[0].footer.text, /Available: .*🍬 · 🙂/)
})

test('pending reward, fatigue and delivery metadata survive closing and reopening SQLite', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'snowball-throw-restart-'))
  const storage = path.join(folder, 'fixture.sqlite')
  let now = 1000000, id = 0
  let db = new Sequelize({ dialect: 'sqlite', storage, logging: false })
  let store = createStore({ sequelize: db, clock: () => now, random: () => 0 })
  const run = (action, extra = {}) => store.execute({ guildId: 'g', userId: 'p', action, interactionId: `disk-${++id}`, ...extra })
  try {
    await run('stats'); await run('stats', { userId: 'q' })
    const hit = await run('throw', { targetId: 'q' })
    await run('arm-throw', { gameId: hit.game.id, delivery: { channelId: 'channel', messageId: 'message' } })
    await db.close()
    now += 3000
    db = new Sequelize({ dialect: 'sqlite', storage, logging: false })
    store = createStore({ sequelize: db, clock: () => now })
    const recovered = await run('show-throw', { gameId: hit.game.id })
    assert.equal(recovered.game.reward, 1)
    assert.equal(recovered.game.delivery.messageId, 'message')
    assert.equal(recovered.player.state.exhaustion.loss, 1)
    await run('show-throw', { gameId: hit.game.id })
    assert.equal((await run('stats')).player.state.pvpRewards, 1)
  } finally {
    await db.close()
    fs.rmSync(folder, { recursive: true, force: true })
  }
})

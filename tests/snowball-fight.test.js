const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { Sequelize } = require('sequelize')
const { fixture } = require('./snowball-fight/fixture')
const { createStore, GameError } = require('../services/winter/snowball-fight/store')
const R = require('../services/winter/snowball-fight/rules')
const { render } = require('../services/winter/snowball-fight/presentation')
const { createHandler, parseButton, restriction } = require('../services/winter/snowball-fight/runtime')
const { commandEnabled } = require('../services/command-environment')
const { progressBar } = require('../services/achievement-progress')

test('registration is repeatable, scoped and preserves the existing profile and currency', async t => {
  const f = await fixture(t)
  assert.equal((await f.execute('start')).player.snowballs, 0)
  await f.execute('daily')
  assert.equal((await f.execute('start')).player.buttons, 20)
  assert.equal((await f.execute('stats', { guildId: 'other' })).onboarding, true)
  assert.equal((await f.read('SnowFightPlayers')).length, 2)
})

test('daily is atomic once per UTC day and grants only currency', async t => {
  const f = await fixture(t)
  f.at(Date.UTC(2026, 10, 9, 23, 59, 59))
  const claims = await Promise.allSettled([f.execute('daily'), f.execute('daily')])
  assert.equal(claims.filter(c => c.status === 'fulfilled').length, 1)
  let p = (await f.execute('stats')).player
  assert.equal(p.buttons, 20); assert.equal(p.snowballs, 0)
  f.advance(1000); await f.edit(p => { p.snowballs = 49 })
  p = (await f.execute('daily')).player
  assert.equal(p.snowballs, 49); assert.equal(p.buttons, 40)
  assert.equal(p.state.dailies, 2)
})

test('quests rotate, count unlimited throw participation and claim once', async t => {
  const f = await fixture(t)
  await f.execute('start', { userId: 'q' }); f.random(.99)
  for (let i = 0; i < 4; i++) await f.execute('throw', { targetId: 'q' })
  const before = (await f.execute('stats')).player.buttons
  const claims = await Promise.allSettled([f.execute('claim'), f.execute('claim')])
  assert.equal(claims.filter(c => c.status === 'fulfilled').length, 1)
  const q = await f.execute('quests')
  assert(q.claimed.includes('participation')); assert.equal(q.player.buttons, before + 15)
  f.advance(R.DAY)
  assert.deepEqual((await f.execute('quests')).claimed, [])
  await assert.rejects(f.execute('claim'), /No completed/)
})

test('remaining shop purchases enforce currency and consumable/cosmetic capacity', async t => {
  const f = await fixture(t)
  await assert.rejects(f.execute('buy', { itemId: 'cocoa' }), /Not enough/)
  await f.execute('daily')
  assert.equal((await f.execute('buy', { itemId: 'cocoa' })).player.state.cocoa, 1)
  await assert.rejects(f.execute('buy', { itemId: 'snowballs' }), /Unknown/)
  await f.edit(p => { p.buttons = 100; p.state.cocoa = 10 })
  await assert.rejects(f.execute('buy', { itemId: 'cocoa' }), /maximum/)
  await f.execute('buy', { itemId: 'snowflake' })
  await assert.rejects(f.execute('buy', { itemId: 'snowflake' }), /maximum/)
  assert.equal((await f.execute('stats')).player.buttons, 60)
})

test('an encounter persists one battle, verifies revision, spends once, and supports cancellation', async t => {
  const f = await fixture(t)
  const b = (await f.execute('fight', { characterId: 'hen' })).battle
  assert.equal((await f.execute('fight', { characterId: 'kyl' })).battle.id, b.id)
  const attack = { guildId: 'g', userId: 'p', interactionId: 'turn', action: 'attack', battleId: b.id, revision: 0 }
  const [a, duplicate] = await Promise.all([f.store.execute(attack), f.store.execute(attack)])
  assert.equal(a.battle.revision, 1); assert.equal(duplicate.battle.revision, 1)
  assert.equal((await f.execute('stats')).player.snowballs, 0)
  await assert.rejects(f.execute('attack', { battleId: b.id, revision: 0 }), /controls expired/)
  const retreat = await f.execute('retreat', { battleId: b.id, revision: 1 })
  assert.equal(retreat.battle.outcome, 'retreat')
  assert.equal((await f.read('SnowFightBattles')).length, 0)
  assert.equal((await f.read('SnowFightEncounters'))[0].outcome, 'retreat')
})

test('cocoa has inventory/HP/usage gates and expiry never progresses combat or rewards', async t => {
  const f = await fixture(t)
  await f.execute('daily'); await f.execute('buy', { itemId: 'cocoa' })
  let b = (await f.execute('fight', { characterId: 'azu' })).battle
  await assert.rejects(f.execute('heal', { battleId: b.id, revision: b.revision }), /HP is full/)
  b = (await f.execute('attack', { battleId: b.id, revision: b.revision })).battle
  const healed = await f.execute('heal', { battleId: b.id, revision: b.revision })
  assert.equal(healed.player.state.cocoa, 0)
  assert.equal(healed.battle.heals, 1)
  assert.equal(healed.player.snowballs, 0)
  f.advance(R.config.combat.expiresMs)
  await f.execute('stats')
  assert.equal((await f.read('SnowFightBattles')).length, 0)
  assert.equal((await f.read('SnowFightEncounters'))[0].outcome, 'expired')
  assert.equal((await f.execute('stats')).player.state.wins, 0)
})

test('three separate UTC-day victories unlock one permanent badge and allow equipment', async t => {
  const f = await fixture(t, { seed: () => 1 })
  await f.edit(p => { p.snowballs = 50 })
  let first = await f.battle()
  assert.equal(first.battle.outcome, 'victory')
  assert.equal((await f.read('SnowFightBadgeProgress'))[0].marks, 1)
  const repeated = await f.battle()
  assert.equal(repeated.battle.outcome, 'victory')
  assert.equal((await f.read('SnowFightBadgeProgress'))[0].marks, 1)
  assert.equal((await f.read('SnowFightLedger', "WHERE reason='victory:hen'")).length, 1)
  await assert.rejects(f.execute('choose', { characterId: 'hen' }), /Unlock/)
  f.advance(R.DAY); await f.battle(); f.advance(R.DAY)
  const unlocked = await f.battle()
  assert.equal(unlocked.unlocked, 'hen')
  assert.equal(unlocked.player.state.badges, 1)
  assert.equal(render(unlocked, 'p').embeds[1].toJSON().title, '🏅 Winter Wars Hendrix Badge Unlocked!')
  assert.equal((await f.read('BadgeOwnership'))[0].badgeId, 'snowball-fight:winter:hen')
  const badges = require('../services/profile-card').recentBadges(await f.read('BadgeOwnership'), require('../services/badges').profileCatalog)
  assert.equal(badges[0].imageCollection, 'Winter')
  assert.equal(badges[0].imageAsset, 'WINTER_HENDRIX_BADGE.png')
  assert.equal((await f.execute('choose', { characterId: 'hen' })).player.state.equipped, 'hen')
  f.advance(R.DAY); await f.battle()
  assert.equal((await f.read('BadgeOwnership')).length, 1)
  assert.equal((await f.read('SnowFightBadgeProgress'))[0].marks, 3)
})

test('achievements grant once, accuracy ranks require minimum throws, and rankings are guild scoped', async t => {
  const f = await fixture(t)
  await f.execute('start', { userId: 'q' })
  const a = await f.execute('throw', { targetId: 'q' })
  await f.execute('arm-throw', { gameId: a.game.id })
  await f.execute('resolve-throw', { gameId: a.game.id, choice: 1, choiceAt: f.now() })
  const before = (await f.execute('stats')).player.buttons
  assert.equal(before, 7)
  await f.execute('achievements')
  assert.equal((await f.execute('stats')).player.buttons, before)
  assert.equal((await f.read('SnowFightAchievements')).length, 1)
  await f.execute('start', { userId: 'q' })
  await f.execute('start', { userId: 'z', guildId: 'elsewhere' })
  await f.edit(p => { p.state.hits = 15; p.state.throws = 20 })
  const leaders = await f.execute('leaderboard', { metric: 'accuracy' })
  assert.deepEqual(leaders.leaders, [{ userId: 'p', score: 75 }])
  assert.equal((await f.execute('stats')).rank, 1)
  const hits = await f.execute('leaderboard', { metric: 'hits' })
  assert.deepEqual(hits.leaders.map(p => p.userId), ['p', 'q'])
  await assert.rejects(f.execute('leaderboard', { metric: 'hits; DROP TABLE SnowFightPlayers' }), /Invalid/)
})

test('additive migration and restarts preserve legacy rows, resources, quests, fights and receipts', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'snowfight-'))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  const storage = path.join(folder, 'fixture.sqlite')
  let db = new Sequelize({ dialect: 'sqlite', storage, logging: false })
  let now = Date.UTC(2026, 10, 9)
  try {
    await db.query('CREATE TABLE WinterPlayers (userId TEXT, snow INTEGER)')
    await db.query("INSERT INTO WinterPlayers VALUES('legacy',123)")
    let store = createStore({ sequelize: db, clock: () => now, seed: () => 42, random: () => .99 })
    const run = (action, id, extra = {}) => store.execute({ guildId: 'g', userId: 'p', action, interactionId: id, ...extra })
    await run('start', 'start'); await run('daily', 'daily')
    await run('start', 'target', { userId: 'q' }); for (let i=0;i<4;i++) await run('throw', 'throw'+i, { targetId: 'q' })
    await run('claim', 'claim')
    const saved = await run('fight', 'fight', { characterId: 'hen' })
    await db.close()
    db = new Sequelize({ dialect: 'sqlite', storage, logging: false })
    store = createStore({ sequelize: db, clock: () => now })
    const replay = await run('daily', 'daily')
    assert.equal(replay.replayed, true); assert.equal(replay.player.buttons, 20)
    assert.equal((await run('fight', 'resume')).battle.id, saved.battle.id)
    assert.equal((await run('stats', 'stats')).player.snowballs, 0)
    assert.deepEqual((await run('quests', 'quests')).claimed, ['participation'])
    assert.deepEqual((await run('quests', 'quests-after-restart')).player.state.daily.quests, R.quests(R.dayAt(now)))
    await assert.rejects(run('claim', 'claim-again'), /No completed/)
    assert.deepEqual((await db.query('SELECT * FROM WinterPlayers'))[0], [{ userId: 'legacy', snow: 123 }])
    assert.equal((await db.query('PRAGMA integrity_check'))[0][0].integrity_check, 'ok')
    assert.deepEqual((await db.query('PRAGMA foreign_key_check'))[0], [])
  } finally { await db.close() }
})

test('presentation, command schema, control ownership, bot-tests scope and production exclusion', async t => {
  const f = await fixture(t)
  const command = require('../commands/Winter/SnowballFight')
  const priorEnabled = R.config.enabled; R.config.enabled = true
  t.after(() => { R.config.enabled = priorEnabled })
  require('../services/command-registry').validateDefinition(command.data.toJSON())
  assert.equal(command.data.toJSON().options.length, 14)
  assert.equal(commandEnabled(command, 'production'), false)
  assert.equal(commandEnabled({ name: 'snow' }, 'development'), false)
  assert.equal(commandEnabled({ name: 'snow', environments: ['production'] }, 'production'), true)
  const oldGuild = process.env.GUILDID
  process.env.GUILDID = R.config.guildId
  t.after(() => { if (oldGuild === undefined) delete process.env.GUILDID; else process.env.GUILDID = oldGuild })
  const interaction = { guildId: R.config.guildId, channelId: '1076618367294771200', user: { id: 'p', bot: false } }
  assert.equal(restriction(interaction, 'development'), null)
  assert.match(restriction({ ...interaction, channelId: 'wrong' }, 'development'), /Use/)
  assert.match(restriction(interaction, 'production'), /development/)
  const receipt = await f.execute('fight', { characterId: 'hen' })
  const output = render(receipt, 'p')
  const controls = output.components[0].toJSON().components
  assert(controls.every(b => b.custom_id.length <= 100))
  assert.equal(controls.at(-1).label, 'Cancel'); assert.equal(controls.at(-1).style, 4)
  assert.equal(parseButton(controls[0].custom_id, 'p').action, 'attack')
  assert.throws(() => parseButton(controls[0].custom_id, 'q'), /another player/)
  assert.throws(() => parseButton('sf:p:buy:fake', 'p'), /Invalid/)
  for (const action of ['stats', 'shop', 'collection', 'quests', 'achievements', 'help', 'news', 'leaderboard']) {
    const view = render(await f.execute(action), 'p')
    for (const embed of view.embeds) assert.doesNotThrow(() => embed.toJSON())
  }
  assert.equal(progressBar(2, 3).length, 10)
  assert(fs.existsSync(path.resolve(__dirname, '../assets/badges/Winter', receipt.battle.character.asset)))
})

test('retired Winter entry points reject stale buttons and do not start old maintenance', async t => {
  const config = require('../config/winter/snowball-fight.json'), oldEnabled = config.enabled
  config.enabled = true
  t.after(() => { config.enabled = oldEnabled })
  const env = process.env.NODE_ENV
  process.env.NODE_ENV = 'development'
  t.after(() => { if (env === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = env })
  const legacy = require('../services/winter/runtime')
  let reply
  await legacy.handle({ reply: async value => { reply = value } })
  assert.match(reply.content, /retired/)
  assert.equal(legacy.startMaintenance({ once: () => { throw Error('Old worker started') } }), undefined)
  assert.equal(require('../services/winter/game/interactions').enabled(), false)
})

test('Discord delivery failure never retries committed gameplay; unauthorized buttons never access the store', async t => {
  const f = await fixture(t)
  let calls = 0, edits = 0
  const handler = createHandler({ authorize: () => null, getStore: () => ({ execute: async input => { calls++; return f.store.execute(input) } }) })
  const interaction = { guildId: 'g', user: { id: 'p' }, id: 'discord',
    isButton: () => false, options: { getSubcommand: () => 'daily', getString: () => null, getInteger: () => null },
    deferReply: async () => {}, editReply: async () => { if (++edits === 1) throw Error('Delivery failed') } }
  const original = console.error
  console.error = () => {}
  try { await handler(interaction) } finally { console.error = original }
  assert.equal(calls, 1)
  assert.equal((await f.execute('stats')).player.buttons, 20)
  await handler({ ...interaction, isButton: () => true, customId: 'sf:other:claim', reply: async out => assert.match(out.content, /another player/) })
  assert.equal(calls, 1)
})

test('two SQLite connections enforce one daily claim and a shared capacity under concurrent writers', async t => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'snowfight-concurrent-'))
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }))
  const databases = [0, 1].map(() => new Sequelize({ dialect: 'sqlite', storage: path.join(folder, 'fixture.sqlite'), logging: false }))
  const stores = databases.map(sequelize => createStore({ sequelize }))
  try {
    await stores[0].execute({ guildId: 'g', userId: 'p', interactionId: 'register', action: 'start' })
    await stores[1].initialize()
    const claims = await Promise.allSettled(stores.map((store, i) => store.execute({ guildId: 'g', userId: 'p', interactionId: `daily${i}`, action: 'daily' })))
    assert.equal(claims.filter(c => c.status === 'fulfilled').length, 1)
    assert.match(claims.find(c => c.status === 'rejected').reason.message, /Already claimed/)
    const state = await stores[0].execute({ guildId: 'g', userId: 'p', interactionId: 'stats', action: 'stats' })
    assert.equal(state.player.buttons, 20); assert.equal(state.player.snowballs, 0)
  } finally { await Promise.all(databases.map(db => db.close())) }
})

// Retired ammunition/cap coverage is preserved in the pre-change test artifact; current throw coverage: snowball-fight-throw.test.js.

test('defeat cannot grant victory currency, marks or a badge', async t => {
  const f = await fixture(t)
  const lost = await f.battle('hen')
  assert.equal(lost.battle.outcome, 'defeat')
  assert.equal(lost.player.state.wins, 0)
  assert.equal((await f.read('SnowFightBadgeProgress')).length, 0)
  assert.equal((await f.read('BadgeOwnership')).length, 0)
  assert.equal((await f.read('SnowFightLedger', "WHERE reason LIKE 'victory:%'")).length, 0)
})

// Retired ammunition/cap coverage is preserved in the pre-change test artifact; current throw coverage: snowball-fight-throw.test.js.

test('offline startup command selection restores idle development and preserves production definitions', () => {
  const { offlineDefinitions } = require('../deploy-commands')
  const root = path.resolve(__dirname, '..')
  const development = offlineDefinitions(root, 'development', Date.UTC(2026, 10, 9)).map(c => c.name)
  const production = offlineDefinitions(root, 'production', Date.UTC(2026, 10, 9)).map(c => c.name)
  assert(!development.includes('snowball-fight')); assert(development.includes('snow'))
  assert(!production.includes('snowball-fight'))
  const productionSnow = production.includes('snow')
  assert.equal(productionSnow, commandEnabled({ name: 'snow', environments: ['development', 'production'], eventKey: 'winter' }, 'production', Date.UTC(2026, 10, 9)))
})

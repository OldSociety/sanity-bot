const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { fixture } = require('./snowball-fight/fixture')
const { render } = require('../services/winter/snowball-fight/presentation')
const { createHandler } = require('../services/winter/snowball-fight/runtime')
const config = require('../config/winter/snowball-fight.json')

test('every first command opens the profile without carrying out or charging the requested action', async t => {
  const f = await fixture(t)
  const command = require('../commands/Winter/SnowballFight').data.toJSON()
  assert(!command.options.some(option => option.name === 'start'))
  for (const option of command.options) {
    const result = await f.execute(option.name, { userId: `new-${option.name}`, targetId: 'missing', characterId: 'missing', itemId: 'missing', amount: 999 })
    assert.equal(result.action, 'stats')
    assert.equal(result.onboarding, true)
    assert.equal(result.player.snowballs, 0)
    assert.equal(result.player.buttons, 0)
    assert.equal(result.player.state.throws, 0)
    assert.equal(result.player.state.dailies, 0)
    assert.equal(result.player.state.collections, 0)
    assert.match(render(result, result.player.userId).embeds[0].toJSON().title, /Snowball Fight/)
  }
  assert.equal((await f.read('SnowFightBattles')).length, 0)
  assert.equal((await f.read('SnowFightDaily')).length, 0)
  assert.equal((await f.read('SnowFightThrows')).length, 0)
  assert.equal((await f.execute('daily', { userId: 'new-daily' })).player.buttons, 20)
})

test('development bot targets can enroll lazily while self and non-member targets still fail', async t => {
  const f = await fixture(t, { allowBotTargets: true })
  const first = await f.execute('throw', { targetId: 'bot', targetBot: true, targetMember: true })
  assert.equal(first.player.state.hits, 1)
  assert.equal((await f.execute('stats', { userId: 'bot' })).player.state.timesHit, 1)
  await f.execute('arm-throw', { gameId: first.game.id })
  await f.execute('resolve-throw', { gameId: first.game.id, choice: 1, choiceAt: f.now() })
  f.advance(10000)
  const second = await f.execute('throw', { targetId: 'bot', targetBot: true, targetMember: true })
  assert.equal(second.player.state.pvpRewards, 2)
  await f.execute('arm-throw', { gameId: second.game.id })
  await f.execute('resolve-throw', { gameId: second.game.id, choice: 1, choiceAt: f.now() })
  await assert.rejects(f.execute('throw', { targetId: 'outside', targetBot: true, targetMember: false }), /server/)
  await assert.rejects(f.execute('throw', { targetId: 'p', targetBot: true }), /another/)
})

test('Candy Cane wording and Available footer preserve balances and ledger identifiers', async t => {
  const f = await fixture(t)
  await f.edit(p => { p.buttons = 37 })
  const stats = await f.execute('stats')
  const view = render(stats, 'p').embeds[0].toJSON()
  assert.equal(view.footer.text, 'Available: 37🍬 · 🙂')
  assert(!JSON.stringify(view).includes('Buttons'))
  const daily = await f.execute('daily')
  assert.equal(daily.player.buttons, 57)
  assert.match(daily.message, /20🍬/)
  assert((await f.read('SnowFightLedger')).some(row => row.resource === 'buttons' && row.delta === 20))
})

test('only four Winter skins are selectable, displayed and resolved to their existing assets', async t => {
  const f = await fixture(t)
  const command = require('../commands/Winter/SnowballFight').data.toJSON()
  const choices = command.options.find(option => option.name === 'choose').options[0].choices
  assert.deepEqual(choices.map(choice => choice.value), ['hen', 'kyl', 'azu', 'req'])
  for (const skin of config.skins) assert(fs.existsSync(path.resolve(__dirname, '../assets/badges/Winter', skin.asset)))
  const collection = render(await f.execute('collection'), 'p').embeds[0].toJSON()
  assert.equal(collection.fields.length, 4)
  assert(!JSON.stringify(collection).includes('Classic'))
  await assert.rejects(f.execute('choose', { characterId: 'max' }), /Winter Wars/)
  const fight = await f.execute('fight', { characterId: 'hen' })
  fight.battle.character.asset = 'HENDRIX_BADGE.png' // An encounter saved before this change.
  assert.equal(render(fight, 'p').embeds[0].toJSON().thumbnail.url, 'attachment://WINTER_HENDRIX_BADGE.png')
})

test('historical Classic ownership is preserved but does not equip a Winter skin', async t => {
  const f = await fixture(t)
  await f.db.query("INSERT INTO BadgeOwnership VALUES('g','p','snowball-fight:classic:hen','snowball-fight','2026-11-09')")
  await f.edit(p => { p.state.equipped = 'hen'; p.state.badges = 1 })
  const profile = (await f.execute('stats')).player
  assert.equal(profile.state.equipped, null)
  assert.equal(profile.state.badges, 0)
  assert.equal((await f.read('BadgeOwnership')).length, 1)
})

test('Discord handler accepts bot targets and first-use commands with target restrictions', async t => {
  const f = await fixture(t, { allowBotTargets: true })
  const replies = []
  const handler = createHandler({ getStore: () => f.store, authorize: () => null, clock: f.now })
  t.after(() => handler.stop())
  const interaction = { guildId: 'g', user: { id: 'new' }, guild: {}, id: 'first-throw',
    isButton: () => false, deferReply: async () => {}, editReply: async value => replies.push(value),
    options: { getSubcommand: () => 'throw', getString: () => null, getInteger: () => null,
      getUser: () => ({ id: 'new', bot: false }), getMember: () => ({ id: 'new' }) } }
  await handler(interaction)
  assert.match(replies[0].embeds[0].toJSON().description, /Welcome/)
  interaction.user.id = 'p'; interaction.id = 'bot-throw'
  interaction.options.getUser = () => ({ id: 'bot', bot: true })
  interaction.options.getMember = () => ({ id: 'bot' })
  await handler(interaction)
  assert.match(replies[1].embeds[0].toJSON().description, /Pick a number/)
})

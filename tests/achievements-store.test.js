const test = require('node:test')
const assert = require('node:assert/strict')
const { Sequelize, DataTypes } = require('sequelize')
const { createStore } = require('../services/achievements/store')

async function fixture(t) {
  const sequelize = new Sequelize({ dialect: 'sqlite', storage: ':memory:', logging: false })
  t.after(() => sequelize.close())
  const User = sequelize.define('Users', { user_id: { type: DataTypes.STRING, primaryKey: true }, bank: DataTypes.INTEGER }, { timestamps: false })
  const Achievement = require('../Models/Achievement/Achievement')(sequelize, DataTypes)
  const UserAchievement = require('../Models/Achievement/UserAchievement')(sequelize, DataTypes)
  await sequelize.sync()
  await User.create({ user_id: 'alice', bank: 95 })
  const models = { Achievement, User, UserAchievement }
  return { ...models, store: createStore(models), other: createStore(models) }
}
const achievement = (name = 'First Steps', secret = false) => ({ name, description: 'Try something new.', secret })

test('store preserves ownership dates and handles missing accounts without creating users', async t => {
  const f = await fixture(t)
  await f.store.create(achievement())
  await f.UserAchievement.create({ userId: 'alice', achievementId: 1, awardedAt: '2026-11-01T12:00:00Z' })
  assert.equal((await f.store.list())[0].name, 'First Steps')
  assert.equal((await f.store.owned('alice'))[0].awardedAt.toISOString(), '2026-11-01T12:00:00.000Z')
  assert.deepEqual(await f.store.owned('missing'), [])
  assert.equal(await f.store.userExists('missing'), false)
  assert.equal(await f.User.count(), 1)
})

test('imports skip database and batch duplicates, serialize with create, and roll back failed batches', async t => {
  const f = await fixture(t)
  await f.store.create(achievement())
  assert.deepEqual(await f.store.import([achievement(), achievement('Second'), achievement('Second')]), { created: 1, skipped: 2 })
  const results = await Promise.all([f.store.create(achievement('Concurrent')), f.other.create(achievement('Concurrent'))])
  assert.deepEqual(results.sort(), [false, true])
  const original = f.Achievement.create
  f.Achievement.create = async function (input, options) {
    if (input.name === 'Fail') throw Error('Injected storage failure')
    return original.call(this, input, options)
  }
  try { await assert.rejects(() => f.store.import([achievement('Rollback'), achievement('Fail')]), /Injected/) }
  finally { f.Achievement.create = original }
  assert.equal(await f.Achievement.count({ where: { name: 'Rollback' } }), 0)
  assert.equal(await f.store.create(achievement('After rollback')), true)
})

test('real wallet awards are duplicate-safe, capped, secret-aware, atomic and retain above-cap balances', async t => {
  const f = await fixture(t)
  await f.store.create(achievement())
  const first = await f.store.find(1)
  const results = await Promise.all([f.store.award('alice', first), f.other.award('alice', first)])
  assert.equal(results.filter(r => r.awarded).length, 1)
  assert.equal((await f.User.findByPk('alice')).bank, 100)
  assert.equal(await f.UserAchievement.count(), 1)
  await f.User.update({ bank: 20 }, { where: { user_id: 'alice' } })
  await f.store.create(achievement('Secret', true))
  assert.equal((await f.store.award('alice', await f.store.find(2))).bank, 40)
  await f.User.update({ bank: 105 }, { where: { user_id: 'alice' } })
  await f.store.create(achievement('Above cap'))
  const above = await f.store.award('alice', await f.store.find(3))
  assert.equal(above.bank, 105); assert.equal(above.credited, 0)
  await f.store.create(achievement('Rollback award'))
  const original = f.User.prototype.update
  f.User.prototype.update = async () => { throw Error('Injected wallet failure') }
  try { await assert.rejects(() => f.store.award('alice', { id: 4 }), /Injected/) }
  finally { f.User.prototype.update = original }
  assert.equal(await f.UserAchievement.count({ where: { achievementId: 4 } }), 0)
  assert.equal((await f.User.findByPk('alice')).bank, 105)
})

test('removal and deletion retain bank behavior and a racing delete prevents orphan awards', async t => {
  const f = await fixture(t)
  await f.store.create(achievement())
  await f.store.award('alice', { id: 1 })
  assert.equal(await f.store.remove('alice', 1), 1)
  assert.equal(await f.store.remove('alice', 1), 0)
  assert.equal((await f.User.findByPk('alice')).bank, 100)
  await f.store.create(achievement('To delete'))
  const [deleted, awarded] = await Promise.all([f.store.delete(2), f.other.award('alice', { id: 2 })])
  assert.equal(deleted, 1)
  assert.deepEqual(awarded, { awarded: false, missing: true })
  assert.equal(await f.UserAchievement.count({ where: { achievementId: 2 } }), 0)
  assert.equal(await f.store.find(2), null)
})

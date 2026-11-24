const { serialize } = require('../spooky/economy')
// Share this queue across store instances so a delete cannot slip between the
// final existence check and a wallet award. Wallet calls retain their own queue.
const writes = new WeakMap()

// Construct only after runtime authorization; importing this module opens no DB.
function createStore(models = require('../../Models/model')) {
  const { Achievement, User, UserAchievement } = models
  const wallet = require('../fate-wallet')
  const mutate = (work, usesWallet = false) => {
    const previous = writes.get(Achievement.sequelize) || Promise.resolve()
    const current = previous.catch(() => {}).then(() => usesWallet ? work() : serialize(Achievement.sequelize, work))
    writes.set(Achievement.sequelize, current.then(() => {}, () => {}))
    return current
  }
  return {
    async list() {
      return (await Achievement.findAll({ order: [['name', 'ASC'], ['id', 'ASC']] })).map(a => a.get({ plain: true }))
    },
    async owned(userId) {
      return (await UserAchievement.findAll({ where: { userId } })).map(a => a.get({ plain: true }))
    },
    find: id => Achievement.findByPk(id),
    userExists: async userId => Boolean(await User.findByPk(userId)),
    async create(input) {
      return mutate(async () => {
        if (await Achievement.findOne({ where: { name: input.name } })) return false
        await Achievement.create(input)
        return true
      })
    },
    // Preserve historical deletion semantics: no wallet or ownership rewrite.
    async delete(id) { return mutate(() => Achievement.destroy({ where: { id } })) },
    award: (userId, achievement) => mutate(async () => {
      const current = await Achievement.findByPk(achievement.id)
      if (!current) return { awarded: false, missing: true }
      return wallet.awardAchievement(User, UserAchievement, {
        userId, achievementId: current.id, amount: current.secret ? 20 : 10,
      })
    }, true),
    remove: (userId, achievementId) => mutate(() => wallet.removeAchievement(UserAchievement, { userId, achievementId }), true),
    async import(rows) {
      return mutate(() => Achievement.sequelize.transaction(async transaction => {
        let created = 0
        for (const row of rows) {
          if (await Achievement.findOne({ where: { name: row.name }, transaction })) continue
          await Achievement.create(row, { transaction })
          created++
        }
        return { created, skipped: rows.length - created }
      }))
    },
  }
}

module.exports = { createStore }

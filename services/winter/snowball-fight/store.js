const { Transaction } = require('sequelize')
const { randomUUID, randomBytes } = require('node:crypto')
const { serialize } = require('../../spooky/economy')
const migration = require('../../../migrations/snowball-fight')
const R = require('./rules')
const T = require('./throw-rules')
class GameError extends Error {}
const requireRule = (condition, message) => { if (!condition) throw new GameError(message) }
function createStore({ sequelize, clock = Date.now, random = Math.random, seed = () => randomBytes(4).readUInt32LE(), config = R.config, allowBotTargets = false, shuffle = T.shuffle }) {
  let initialized
  function initialize() {
    return initialized ||= serialize(sequelize, () => sequelize.transaction({ type: Transaction.TYPES.IMMEDIATE },
      transaction => migration.up(sequelize.getQueryInterface(), { transaction }))).catch(error => { initialized = null; throw error })
  }
  async function execute(input) {
    for (const key of ['guildId', 'userId', 'interactionId', 'action'])
      if (typeof input[key] !== 'string' || !input[key]) throw Error(`Missing ${key}`)
    await initialize()
    return serialize(sequelize, () => sequelize.transaction({ type: Transaction.TYPES.IMMEDIATE }, async transaction => {
      const now = clock(), day = R.dayAt(now)
      const identity = JSON.stringify([input.guildId, input.userId, input.action, input.targetId || null,
        input.characterId || null, input.itemId || null, input.amount ?? null, input.questId || null,
        input.battleId || null, input.revision ?? null, input.metric || null, input.page ?? null, input.gameId || null, input.choice ?? null])
      const query = (sql, bind = {}) => sequelize.query(sql, { bind, transaction })
      const rows = async (sql, bind) => (await query(sql, bind))[0]
      const prior = (await rows('SELECT * FROM SnowFightReceipts WHERE id=$id', { id: input.interactionId }))[0]
      if (prior) {
        if (prior.identity !== identity) throw Error('Snowball interaction replay identity mismatch')
        return { ...JSON.parse(prior.response), replayed: true }
      }
      const scope = { guild: input.guildId, user: input.userId }
      const readPlayer = async user => {
        const row = (await rows('SELECT * FROM SnowFightPlayers WHERE guildId=$guild AND userId=$user', { ...scope, user }))[0]
        if (!row) return null
        const state = JSON.parse(row.state)
        R.currentDay(state, now)
        T.recover(state, now, config.throwGame)
        const owned = (await rows('SELECT badgeId FROM BadgeOwnership WHERE guildId=$guild AND userId=$user', { ...scope, user })).map(row => row.badgeId)
        state.badges = config.skins.filter(skin => owned.includes(R.badgeId(skin.id))).length
        if (state.equipped && !owned.includes(R.badgeId(state.equipped))) state.equipped = null
        return { userId: user, snowballs: row.snowballs, buttons: row.buttons, state }
      }
      const save = p => query(`UPDATE SnowFightPlayers SET state=$state,snowballs=$snowballs,buttons=$buttons,
        throws=$throws,hits=$hits,wins=$wins,badges=$badges WHERE guildId=$guild AND userId=$user`,
      { ...scope, user: p.userId, state: JSON.stringify(p.state), snowballs: p.snowballs, buttons: p.buttons,
        throws: p.state.throws, hits: p.state.hits, wins: p.state.wins, badges: p.state.badges })
      let p = await readPlayer(input.userId)
      const ledger = async (player, resource, delta, reason) => {
        if (!delta) return
        requireRule(Number.isSafeInteger(delta) && Number.isSafeInteger(player[resource] + delta) && player[resource] + delta >= 0,
          `Not enough ${resource === 'buttons' ? 'Candy Canes' : resource}.`)
        player[resource] += delta
        await query(`INSERT INTO SnowFightLedger(interactionId,guildId,userId,resource,delta,balance,reason,at)
          VALUES($id,$guild,$user,$resource,$delta,$balance,$reason,$at)`,
        { ...scope, user: player.userId, id: input.interactionId, resource, delta, balance: player[resource], reason, at: now })
      }
      const coins = (amount, reason) => ledger(p, 'buttons', amount, reason)
      const activity = () => R.progress(p.state, 'activity')
      const target = async () => {
        requireRule(input.targetId && input.targetId !== input.userId && (!input.targetBot || allowBotTargets), 'Choose another participating member.')
        requireRule(input.targetMember !== false, 'Choose a member of this server.')
        let other = await readPlayer(input.targetId)
        if (!other && input.targetBot && allowBotTargets) {
          other = { userId: input.targetId, snowballs: 0, buttons: 0, state: R.fresh(now) }
          await query('INSERT INTO SnowFightPlayers(guildId,userId,state,snowballs,buttons) VALUES($guild,$user,$state,0,0)',
            { ...scope, user: other.userId, state: JSON.stringify(other.state) })
        }
        requireRule(other, 'That member has not opened Snowball Fight yet.')
        return other
      }
      const receipt = { action: input.action, at: now, resetAt: R.resetAt(now), notices: [] }
      if (!p) {
        p = { userId: input.userId, snowballs: 0, buttons: 0, state: R.fresh(now) }
        await query(`INSERT INTO SnowFightPlayers(guildId,userId,state,snowballs,buttons) VALUES($guild,$user,$state,0,0)`,
          { ...scope, state: JSON.stringify(p.state) })
        receipt.action = 'stats'
        receipt.onboarding = true
        receipt.message = 'Welcome to Snowball Fight! Throw a snowball, claim your daily reward, or challenge a character.'
      } else if (input.action === 'start') receipt.message = 'Your existing profile is ready. Your progress has been preserved.'
      // First use opens the profile only. The requested action is neither spent nor queued.
      const action = receipt.onboarding ? 'stats' : input.action
      let battle = (await rows('SELECT state FROM SnowFightBattles WHERE guildId=$guild AND userId=$user', scope))[0]
      battle = battle ? JSON.parse(battle.state) : null
      const closeBattle = async () => {
        await query(`INSERT INTO SnowFightEncounters(id,guildId,userId,characterId,outcome,rounds,snowballs,at)
          VALUES($id,$guild,$user,$character,$outcome,$rounds,$snowballs,$at)`,
        { ...scope, id: battle.id, character: battle.character.id, outcome: battle.outcome, rounds: battle.rounds, snowballs: battle.spent, at: now })
        await query('DELETE FROM SnowFightBattles WHERE guildId=$guild AND userId=$user', scope)
      }
      // Expiry only records an abandoned encounter. Never advances combat or grants rewards.
      if (battle && now >= battle.expiresAt) {
        battle.outcome = 'expired'
        await closeBattle()
        receipt.notices.push('Your previous encounter expired without rewards.')
        battle = null
      }
      const s = p.state
      const finishThrow = async choice => {
        const game = s.throwGame
        if (!game || game.phase !== 'pick') return
        game.reward = 1 + choice
        await coins(game.reward, 'pvp-hit')
        s.pvpRewards += game.reward; s.daily.pvpRewards += game.reward
        await query('UPDATE SnowFightThrows SET reward=$reward WHERE id=$id AND guildId=$guild AND attacker=$user', { ...scope, id: game.throwId, reward: game.reward })
        game.phase = 'ready'; game.deadline = null
      }
      const pending = s.throwGame
      if (pending?.phase === 'pick') {
        const due = pending.deadline || pending.createdAt + config.throwGame.undeliveredMs
        const reserved = action === 'resolve-throw' && input.gameId === pending.id && input.choice > 0 && Number.isFinite(input.choiceAt) && input.choiceAt >= pending.createdAt && input.choiceAt < due
        if (now >= due && !reserved) {
          await finishThrow(0)
          pending.deadline = due + config.throwGame.repeatMs
          if (now >= pending.deadline) pending.phase = 'closed'
        }
      }
      if (pending?.phase === 'ready' && pending.deadline && now >= pending.deadline) pending.phase = 'closed'
      if (action === 'daily') {
        requireRule(!(await rows('SELECT 1 FROM SnowFightDaily WHERE guildId=$guild AND userId=$user AND day=$day', { ...scope, day })).length,
          `Already claimed today. Next reset <t:${Math.floor(R.resetAt(now) / 1000)}:R>.`)
        await query('INSERT INTO SnowFightDaily VALUES($guild,$user,$day)', { ...scope, day })
        await coins(config.daily.buttons, 'daily')
        s.dailies++; activity()
        receipt.message = `Daily claimed: ${config.daily.buttons}🍬.`
      } else if (['throw', 'repeat-throw'].includes(action)) {
        if (action === 'repeat-throw') {
          requireRule(s.throwGame?.id === input.gameId && s.throwGame.phase === 'ready' && s.throwGame.deadline && now < s.throwGame.deadline, 'That Throw! button expired. Use /snowball-fight throw.')
          requireRule(input.targetId === s.throwGame.targetId, 'That target changed.')
        }
        requireRule(s.throwGame?.phase !== 'pick', 'Finish your current throw first.')
        const other = await target()
        const hit = random() * 100 < T.recover(s, now, config.throwGame)
        s.lastThrow = now; s.throws++; s.hits += Number(hit); s.streak = hit ? s.streak + 1 : 0
        s.bestStreak = Math.max(s.bestStreak, s.streak)
        R.progress(s, 'throws')
        if (hit) { T.tire(s, now, config.throwGame); other.state.timesHit++; R.progress(s, 'hits') }
        s.daily.counters.bestStreak = hit ? Math.max(s.daily.counters.bestStreak || 0, (s.daily.counters.streak || 0) + 1) : s.daily.counters.bestStreak || 0
        s.daily.counters.streak = hit ? (s.daily.counters.streak || 0) + 1 : 0
        const order = shuffle()
        requireRule(Array.isArray(order) && [...order].sort().join() === '1,2,3,4,5', 'Invalid throw button order.')
        s.throwGame = { id: randomUUID(), throwId: input.interactionId, targetId: input.targetId, targetBot: Boolean(input.targetBot),
          phase: hit ? 'pick' : 'ready', hit, order, createdAt: now, deadline: null, reward: 0 }
        await query('INSERT INTO SnowFightThrows VALUES($id,$guild,$user,$target,$hit,0,$at)',
          { ...scope, id: input.interactionId, target: input.targetId, hit: Number(hit), at: now })
        await save(other); activity()
      } else if (['resolve-throw', 'arm-throw', 'expire-throw', 'show-throw'].includes(action)) {
        const game = s.throwGame
        requireRule(game && game.id === input.gameId, 'These throw controls expired. Use /snowball-fight throw.')
        if (action === 'resolve-throw' && game.phase === 'pick') {
          requireRule(Number.isInteger(input.choice) && input.choice >= 0 && input.choice <= 5, 'Choose a visible number.')
          const timely = game.deadline && Number.isFinite(input.choiceAt) && input.choiceAt >= game.createdAt && input.choiceAt < game.deadline
          if (input.choice && !timely) await finishThrow(0)
          else {
            requireRule(input.choice || (game.deadline && now >= game.deadline), 'The throw is still open.')
            await finishThrow(input.choice)
          }
        }
        if (action === 'arm-throw') {
          if (input.delivery) game.delivery = { channelId: input.delivery.channelId, messageId: input.delivery.messageId }
          if (!game.deadline && ['pick', 'ready'].includes(game.phase)) {
            const visibleAt = Number.isFinite(input.visibleAt) ? Math.max(game.createdAt, Math.min(now, input.visibleAt)) : now
            game.deadline = visibleAt + (game.phase === 'pick' ? config.throwGame.pickMs : config.throwGame.repeatMs)
          }
        }
        if (action === 'expire-throw' && game.phase === 'ready' && game.deadline && now >= game.deadline) game.phase = 'closed'
      } else if (action === 'buy') {
        const item = config.items.find(item => item.id === input.itemId)
        requireRule(item, 'Unknown shop item.')
        requireRule((s[item.id] || 0) + item.quantity <= item.capacity, 'You already own the maximum quantity.')
        await coins(-item.price, `purchase:${item.id}`)
        s[item.id] = (s[item.id] || 0) + item.quantity
        receipt.message = `Purchased ${item.name} for ${item.price}🍬.`
      } else if (action === 'claim') {
        const available = s.daily.quests.filter(q => !input.questId || q.id === input.questId)
        requireRule(available.length > 0, 'That quest is not assigned today.')
        let count = 0
        for (const q of available) {
          const claimed = (await rows('SELECT 1 FROM SnowFightQuestClaims WHERE guildId=$guild AND userId=$user AND day=$day AND questId=$quest',
            { ...scope, day, quest: q.id })).length
          if (claimed || (s.daily.counters[q.counter] || 0) < q.target) continue
          await query('INSERT INTO SnowFightQuestClaims VALUES($guild,$user,$day,$quest)', { ...scope, day, quest: q.id })
          await coins(q.reward, `quest:${q.id}`); count++
        }
        requireRule(count > 0, 'No completed, unclaimed quests yet.')
        receipt.message = `Claimed ${count} quest reward${count === 1 ? '' : 's'}.`
      } else if (action === 'choose') {
        requireRule(config.skins.some(c => c.id === input.characterId), 'Choose a Winter Wars skin.')
        const owned = await rows('SELECT 1 FROM BadgeOwnership WHERE guildId=$guild AND userId=$user AND badgeId=$badge',
          { ...scope, badge: R.badgeId(input.characterId) })
        requireRule(owned.length, 'Unlock that character badge before equipping it.')
        s.equipped = input.characterId
        receipt.message = `Equipped Winter Wars ${config.characters.find(c => c.id === s.equipped).name}.`
      } else if (action === 'fight') {
        if (!battle) {
          const character = config.characters.find(c => c.id === input.characterId && c.enabled)
          requireRule(character, 'Choose an available character: Hendrix, Kylax or Azulis.')
          battle = { id: randomUUID(), revision: 0, seed: seed() >>> 0, rules: { ...config.combat }, character: { ...character },
            hp: config.combat.playerHp, enemyHp: character.hp, rounds: 0, spent: 0, heals: 0, expiresAt: now + config.combat.expiresMs, outcome: null }
        }
        receipt.message = `Challenge: Winter Wars ${battle.character.name}. Throw freely. Cocoa uses your turn. Defeat after ${battle.rules.maxRounds} turns; no automatic turns.`
      } else if (['attack', 'heal', 'retreat'].includes(action)) {
        requireRule(battle && battle.id === input.battleId && battle.revision === input.revision, 'These fight controls expired. Reopen /snowball-fight fight to resume your saved encounter.')
        if (action === 'retreat') {
          battle.outcome = 'retreat'; battle.revision++; battle.last = 'You retreated safely. No rewards were granted.'
        } else {
          if (action === 'heal') {
            requireRule(s.cocoa > 0 && battle.heals < battle.rules.maxHeals && battle.hp < battle.rules.playerHp, 'Cocoa is unavailable, HP is full, or the encounter limit was reached.')
            s.cocoa--
          }
          R.turn(battle, action); R.progress(s, 'fightTurns'); activity()
        }
        if (battle.outcome) {
          if (battle.outcome === 'victory') {
            s.wins++; R.progress(s, 'wins')
            const character = battle.character.id
            const qualified = !(await rows(`SELECT 1 FROM SnowFightCharacterDays WHERE guildId=$guild AND userId=$user AND characterId=$character AND day=$day`, { ...scope, character, day })).length
            if (qualified) {
              await query('INSERT INTO SnowFightCharacterDays VALUES($guild,$user,$character,$day)', { ...scope, character, day })
              await coins(battle.rules.reward, `victory:${character}`)
              await query(`INSERT INTO SnowFightBadgeProgress VALUES($guild,$user,$character,1)
                ON CONFLICT(guildId,userId,characterId) DO UPDATE SET marks=MIN(marks+1,$cap)`,
              { ...scope, character, cap: battle.rules.badgeVictories })
              const marks = (await rows('SELECT marks FROM SnowFightBadgeProgress WHERE guildId=$guild AND userId=$user AND characterId=$character', { ...scope, character }))[0].marks
              receipt.notices.push(`Winter Wars ${battle.character.name}: ${marks}/${battle.rules.badgeVictories} badge marks. +${battle.rules.reward} Candy Canes.`)
              if (marks >= battle.rules.badgeVictories && config.skins.some(skin => skin.id === character)) {
                const badge = R.badgeId(character)
                const existing = await rows('SELECT 1 FROM BadgeOwnership WHERE guildId=$guild AND userId=$user AND badgeId=$badge', { ...scope, badge })
                if (!existing.length) {
                  await require('../../badges').awardOwnership({ sequelize, transaction, guildId: input.guildId, userId: input.userId,
                    badgeId: badge, sourceEventId: 'snowball-fight', now: new Date(now) })
                  s.badges++; receipt.unlocked = character
                }
              }
            } else receipt.notices.push('Victory recorded. Badge marks and Candy Canes are limited to the first victory per character per UTC day.')
          }
          await closeBattle()
        }
        receipt.message = `${battle.last}${battle.outcome ? ` Result: ${battle.outcome}.` : ''}`
      } else if (!['start', 'stats', 'quests', 'achievements', 'collection', 'shop', 'item-info', 'leaderboard', 'news', 'help'].includes(action)) {
        throw new GameError('Unknown snowball-fight action.')
      }
      for (const achievement of R.achievements) {
        if ((s[achievement.counter] || 0) < achievement.target || s.achievements.includes(achievement.id)) continue
        await query('INSERT INTO SnowFightAchievements VALUES($guild,$user,$achievement,$at)', { ...scope, achievement: achievement.id, at: now })
        s.achievements.push(achievement.id)
        await coins(config.achievementReward, `achievement:${achievement.id}`)
        receipt.notices.push(`Achievement unlocked: ${achievement.name}! +${config.achievementReward} Candy Canes.`)
      }
      await save(p)
      if (battle && !battle.outcome) await query(`INSERT INTO SnowFightBattles VALUES($guild,$user,$state)
        ON CONFLICT(guildId,userId) DO UPDATE SET state=excluded.state`, { ...scope, state: JSON.stringify(battle) })
      if (['throw', 'repeat-throw', 'resolve-throw', 'arm-throw', 'expire-throw', 'show-throw'].includes(action)) {
        receipt.game = s.throwGame
        if (receipt.game) receipt.message = receipt.game.phase === 'pick' ? 'Pick a number!' : receipt.game.hit
          ? 'You hit <@' + receipt.game.targetId + '>! +' + receipt.game.reward + '🍬.'
          : 'You missed <@' + receipt.game.targetId + '>. +0🍬.'
      }
      receipt.player = p
      if (['stats', 'start'].includes(action)) receipt.rank = 1 + (await rows(`SELECT COUNT(*) AS count FROM SnowFightPlayers
        WHERE guildId=$guild AND (hits>$hits OR (hits=$hits AND userId<$user))`, { ...scope, hits: s.hits }))[0].count
      if (['fight', 'attack', 'heal', 'retreat'].includes(action)) receipt.battle = battle
      if (action === 'collection') {
        receipt.marks = await rows('SELECT characterId,marks FROM SnowFightBadgeProgress WHERE guildId=$guild AND userId=$user', scope)
        receipt.owned = (await rows('SELECT badgeId FROM BadgeOwnership WHERE guildId=$guild AND userId=$user', scope)).map(row => row.badgeId)
      }
      if (['quests', 'claim'].includes(action)) receipt.claimed = (await rows('SELECT questId FROM SnowFightQuestClaims WHERE guildId=$guild AND userId=$user AND day=$day', { ...scope, day })).map(q => q.questId)
      if (action === 'item-info') requireRule(config.items.some(item => item.id === input.itemId), 'Unknown item.')
      receipt.itemId = input.itemId || null
      if (action === 'leaderboard') {
        const metric = input.metric || 'hits', page = input.page || 1
        requireRule(['hits', 'accuracy', 'wins', 'badges'].includes(metric) && Number.isSafeInteger(page) && page >= 1 && page <= 10000, 'Invalid leaderboard selection.')
        const score = metric === 'accuracy' ? '100.0*hits/throws' : metric
        const where = metric === 'accuracy' ? `AND throws >= ${config.pvp.accuracyMinimum}` : ''
        receipt.leaders = await rows(`SELECT userId,${score} AS score FROM SnowFightPlayers WHERE guildId=$guild ${where}
          ORDER BY score DESC,userId ASC LIMIT 10 OFFSET $offset`, { guild: input.guildId, offset: (page - 1) * 10 })
        receipt.metric = metric; receipt.page = page
      }
      await query('INSERT INTO SnowFightReceipts VALUES($id,$identity,$response,$at)',
        { id: input.interactionId, identity, response: JSON.stringify(receipt), at: now })
      return receipt
    }))
  }
  async function prompts() {
    await initialize()
    return serialize(sequelize, async () => (await sequelize.query('SELECT guildId,userId,state FROM SnowFightPlayers'))[0]
      .map(row => ({ guildId: row.guildId, userId: row.userId, game: JSON.parse(row.state).throwGame }))
      .filter(row => row.game && row.game.phase !== 'closed'))
  }
  async function throwState(guildId, userId) {
    await initialize()
    return serialize(sequelize, async () => {
      const rows = (await sequelize.query('SELECT state FROM SnowFightPlayers WHERE guildId=$guild AND userId=$user', { bind: { guild: guildId, user: userId } }))[0]
      return rows[0] ? JSON.parse(rows[0].state).throwGame || null : null
    })
  }
  return { initialize, execute, prompts, throwState }
}
module.exports = { createStore, GameError }

const { randomInt } = require('node:crypto')
// Arena controller's finale uses this Fisher–Yates permutation and reserves the
// first valid pick before acknowledging Discord. Throw controls follow that pattern.
function shuffle() {
  const values = [1, 2, 3, 4, 5]
  for (let i = 4; i > 0; i--) {
    const j = randomInt(i + 1)
    ;[values[i], values[j]] = [values[j], values[i]]
  }
  return values
}
function recover(state, now, rules) {
  state.exhaustion ||= { loss: 0, anchor: now }
  const fatigue = state.exhaustion
  const minutes = Math.max(0, Math.floor((now - fatigue.anchor) / rules.recoveryMs))
  if (minutes) {
    fatigue.loss = Math.max(0, fatigue.loss - minutes)
    fatigue.anchor += minutes * rules.recoveryMs
  }
  if (!fatigue.loss) fatigue.anchor = now
  return rules.baseAccuracy - fatigue.loss
}
function tire(state, now, rules) {
  recover(state, now, rules)
  state.exhaustion.loss = Math.min(rules.baseAccuracy - rules.minimumAccuracy, state.exhaustion.loss + 1)
}
function face(state) {
  const loss = state.exhaustion?.loss || 0
  return loss < 5 ? '🙂' : loss < 10 ? '😶' : '😫'
}
module.exports = { shuffle, recover, tire, face }

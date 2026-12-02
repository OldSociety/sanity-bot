// Current idle campaign extension. Pure state transitions; no database or Discord.
const config = require('../../../config/winter/game/campaign.json');
const emptyRecord = () => ({ wins: 0, losses: 0, attacks: 0, hits: 0, enemyAttacks: 0, enemyHits: 0 });
const costTo = (n) => n * (n + 1) / 2;
const ammunitionDefinitions = new WeakMap();
function ensure(s) {
  if (s.campaign?.initialized === config.version) return s.campaign;
  const c = s.campaign ||= { version: config.version, recipes: {}, characters: {}, trials: {}, awards: {}, yellowRemainder: 0, soulRemainder: 0,
    supply: { plan: 'off', type: 'red', reserve: 0, credit: 0, remainder: 0 } };
  for (const type of ['yellow', 'diamond', 'necro', 'yellowResource', 'souls']) s.wallet[type] ??= 0;
  for (const r of config.snowmen) s.tiers[r.tier] ||= emptyRecord();
  c.initialized = config.version;
  return c;
}
const wins = (s, n) => s.tiers[n]?.wins || 0;
function character(s, id) {
  const spec = config.characters.find((c) => c.id === id);
  if (!spec) throw Error('Unknown Winter character.');
  const invited = id === 'hen' ? s.strength >= 50 && s.lift50Completed : id === 'azu' ? s.tier >= 4 && s.soupKitchenOwned : id === 'req' ? s.tier >= 5 : s.tier >= 6;
  const ready = Boolean(invited && (id === 'hen' || wins(s, id === 'azu' ? 4 : id === 'req' ? 6 : 8) >= 100));
  const won = Boolean(ensure(s).trials[id]?.won);
  const owned = Boolean(s.campaign.characters[id]);
  const claimable = won && (id !== 'hen' || (s.strength >= 100 && s.lift100Completed));
  const requirement = owned ? 'Already collected permanently. Select the portrait in Characters.' : id === 'hen' ? `STR ${s.strength}/100; lifts 50 ${s.lift50Completed?'✓':'—'} / 75 ${s.lift75Completed?'✓':'—'} / 100 ${s.lift100Completed?'✓':'—'} lb; trial ${won ? 'won' : 'not won'}`
    : id === 'azu' ? `Reached Golden ${s.tier>=4?'✓':'—'}; Soup Kitchen ${s.soupKitchenOwned?'✓':'—'}; S4 ${wins(s, 4)}/100; trial ${won ? 'won' : 'not won'}`
    : id === 'req' ? `Reached Diamond ${s.tier>=5?'✓':'—'}; S6 ${wins(s, 6)}/100; trial ${won ? 'won' : 'not won'}`
    : `Reached Necro ${s.tier>=6?'✓':'—'}; S8 ${wins(s, 8)}/100; trial ${won ? 'won' : 'not won'}`;
  return { ...spec, invited, ready, won, owned, claimable, requirement,
    status: owned ? 'Owned' : claimable ? 'Claim' : won ? 'Requirements remaining' : ready ? 'Trial ready' : invited ? 'Invited' : 'Locked' };
}
function ammo(s, type, rules, emporium) {
  const c = ensure(s);
  let definitions = ammunitionDefinitions.get(rules);
  if (!definitions) {
    definitions = {};
    const entries = { ...config.ammo,
      red: { resource:'red', units:1, snow:rules.redSnowCost, damage:rules.redDamage },
      legacyFire: { resource:'red', units:emporium.fireFlowerAmmo, snow:rules.redSnowCost * emporium.fireFlowerAmmo, damage:rules.redDamage * emporium.fireFlowerMultiplier },
      ice: { resource:'ice', units:1, snow:rules.iceSnowCost, damage:rules.iceDamage } };
    for (const [id,a] of Object.entries(entries)) definitions[id] = [false,true].map(unlocked => Object.freeze({type:id,...a,resource:a.resource||id,units:a.units||1,unlocked}));
    ammunitionDefinitions.set(rules, definitions);
  }
  const unlocked = type === 'ice' ? s.iceRecipe : ['red','spicy','fire'].includes(type) ? s.redRecipe && (type !== 'fire' || s.fireFlowerOwned) : c.recipes[type];
  return definitions[type === 'red' && s.fireFlowerOwned ? 'legacyFire' : type]?.[unlocked ? 1 : 0] || null;
}
function available(s, type, rules, emporium) {
  const a = ammo(s, type, rules, emporium);
  return Boolean(a?.unlocked && s.wallet[a.resource] >= a.units);
}
function purchase(s, type, attempts, ctx) {
  const a = ammo(s, type, ctx.rules, ctx.emporium);
  if (!a?.unlocked || !Number.isSafeInteger(attempts) || attempts < 1) throw Error('Unlock this recipe and choose a valid quantity.');
  const costs = { snow: a.snow * attempts, yellowResource: (a.yellowResource || 0) * attempts, souls: (a.souls || 0) * attempts };
  for (const [resource, cost] of Object.entries(costs)) if (!Number.isSafeInteger(cost) || cost > s.wallet[resource]) throw Error(`Not enough ${resource}.`);
  for (const [resource, cost] of Object.entries(costs)) if (cost) ctx.change(s, resource, -cost, 'ammunition');
  ctx.change(s, a.resource, a.units * attempts, 'ammunition');
}
function accrue(s, elapsed, ctx) {
  const c = ensure(s);
  for (const [resource, field, interval, minTier] of [['yellowResource', 'yellowRemainder', config.yellowIntervalMs, 4], ['souls', 'soulRemainder', config.soulIntervalMs, 6]]) {
    if (s.tier < minTier) continue;
    const total = c[field] + elapsed;
    const n = Math.floor(total / interval);
    if (n) ctx.change(s, resource, n, 'gathering');
    c[field] = total % interval;
  }
  const p = c.supply, percent = config.supplyPlans[p.plan];
  if (percent) {
    const total = elapsed * ctx.rate(s) * percent + p.remainder;
    p.credit = Math.min(ctx.rate(s) * 3600 * config.supplyCreditHours * percent / 100, p.credit + Math.floor(total / 100000));
    p.remainder = total % 100000;
  }
}
function restock(s, ctx) {
  const p = ensure(s).supply;
  if (p.plan === 'off') return;
  const a = ammo(s, p.type, ctx.rules, ctx.emporium), n = config.supplyBatch;
  if (!a?.unlocked || s.wallet[a.resource] >= a.units || p.credit < a.snow * n || s.wallet.snow < a.snow * n + p.reserve ||
      s.wallet.yellowResource < (a.yellowResource || 0) * n || s.wallet.souls < (a.souls || 0) * n) return;
  purchase(s, p.type, n, ctx);
  p.credit -= a.snow * n;
  s.equipped = p.type;
}
function allowed(s, type) {
  if (s.trial) return true;
  if (s.target <= 3) return true;
  if (s.target === 4) return ['fire', 'yellow', 'diamond', 'necro'].includes(type) || (type === 'red' && s.fireFlowerOwned);
  return config.snowmen.find((r) => r.tier === s.target)?.ammo.includes(type) || false;
}
function award(s, id, at = s.now) {
  ensure(s).awards[id] ||= { gameAt: at };
  s.milestones[id] ??= at;
}
function milestones(s) {
  const c = ensure(s);
  if (s.tier >= 4) award(s, 'golden', s.milestones.goldenShovel ?? s.now);
  if ((s.foodDonatedTenths || 0) >= 500) award(s, 'kitchen50');
  if ((s.foodDonatedTenths || 0) >= 1000) award(s, 'kitchen100');
  if (c.awards.story && config.characters.every((x) => c.characters[x.id])) award(s, 'full-roster');
}
function validate(s) {
  const c = s.campaign;
  if (!c) return;
  const integer = (n) => Number.isSafeInteger(n) && n >= 0;
  if (c.version !== config.version || !integer(c.yellowRemainder) || c.yellowRemainder >= config.yellowIntervalMs || !integer(c.soulRemainder) || c.soulRemainder >= config.soulIntervalMs) throw Error('Invalid campaign generation checkpoint.');
  const p = c.supply;
  if (!p || !Object.hasOwn(config.supplyPlans, p.plan) || !['red','ice',...Object.keys(config.ammo)].includes(p.type) || !integer(p.credit) || !integer(p.remainder) || p.remainder >= 100000 || !integer(p.reserve)) throw Error('Invalid supply checkpoint.');
  const ids = config.characters.map(p => p.id);
  if (Object.keys(c.characters).some(id => !ids.includes(id)) || (c.equippedCharacter && !c.characters[c.equippedCharacter])) throw Error('Invalid character ownership checkpoint.');
  if (s.trial && (!ids.includes(s.trial.id) || !['active','won','defeated'].includes(s.trial.status) || !s.trial.saved || s.trial.saved.playerDelay < 1 || s.trial.saved.enemyDelay < 1)) throw Error('Invalid character trial checkpoint.');
}
function finishTrial(s, won, ctx) {
  const c = ensure(s), id = s.trial.id, path = c.trials[id] ||= {};
  s.trial.status = won ? 'won' : 'defeated';
  if (won) {
    path.won = true;
    s.trial.record.wins++;
    if (!path.paid) {
      ctx.change(s, 'sweat', config.trialReward, `trial-${id}`);
      path.paid = true;
      award(s, `trial-${id}`);
    }
  } else { s.penalized = true; s.trial.record.losses++; }
  s.active = false;
}
function action(s, name, q, ctx) {
  const c = ensure(s);
  const done = (message = null) => ({ handled: true, message });
  const requireThat = (condition, message) => { if (!condition) throw Error(message); };
  const debit = (resource, n, source) => ctx.change(s, resource, -n, source);
  const spendSnow = (n, source) => {
    // New trades debit ordinary snow directly; their labels show that currency.
    requireThat(s.wallet.snow >= n, `Requires ${n.toLocaleString('en-US')} snow.`);
    debit('snow', n, source);
  };
  if (['characters', 'supplies', 'supply-reserves', 'expedition', 'collection', 'trial', 'finale'].includes(name)) return done();
  if (name.startsWith('trial-')) {
    if (name === 'trial-leave') {
      requireThat(s.trial, 'No trial is selected.');
      const saved = s.trial.saved;
      Object.assign(s, { playerHp: saved.playerHp, enemyHp: saved.enemyHp, penalized: saved.penalized, active: saved.active,
        nextPlayerAt: Math.max(s.now + saved.playerDelay, (s.lastAttackAt ?? -3000) + ctx.rules.playerIntervalMs), nextEnemyAt: s.now + saved.enemyDelay });
      delete s.trial;
      return done('Your snowman fight resumes from its saved position.');
    }
    if (name === 'trial-retry') {
      requireThat(s.trial && s.trial.status === 'defeated', 'Retry is available after a trial defeat.');
      s.penalized = false; s.trial.status = 'active'; s.active = true;
      ctx.reset(s);
      s.nextPlayerAt = Math.max(s.now + ctx.rules.playerIntervalMs, (s.lastAttackAt ?? -3000) + ctx.rules.playerIntervalMs);
      return done('Retrying the trial. Your normal fight remains paused.');
    }
    if (name === 'trial-start') {
      const p = character(s, q);
      requireThat(p.ready, p.requirement);
      requireThat(!s.trial, 'Leave the current trial first.');
      s.trial = { id: q, status: 'active', record: emptyRecord(), saved: { playerHp: s.playerHp, enemyHp: s.enemyHp, penalized: s.penalized, active: s.active,
        playerDelay: Math.max(1, s.nextPlayerAt - s.now), enemyDelay: Math.max(1, s.nextEnemyAt - s.now) } };
      s.penalized = false; s.active = true;
      ctx.reset(s);
      s.nextPlayerAt = Math.max(s.now + ctx.rules.playerIntervalMs, (s.lastAttackAt ?? -3000) + ctx.rules.playerIntervalMs);
      return done(`${p.name}'s trial begins. Snow and passive Sweat continue; snowman victories and Buttons pause.`);
    }
  }
  if (name === 'character-claim') {
    const p = character(s, q);
    requireThat(!p.owned, 'This character is already owned.');
    requireThat(p.claimable, p.requirement);
    c.characters[q] = { gameAt: s.now };
    milestones(s);
    return done(`${p.name} unlocked permanently. Select the portrait in Characters; your combat stats are unchanged.`);
  }
  if (name === 'character-equip') {
    const p = character(s, q);
    requireThat(p.owned, 'Unlock this character before selecting the portrait.');
    c.equippedCharacter = q;
    return done(`${p.name} selected. This changes presentation only.`);
  }
  if (name === 'buy-seal') {
    requireThat(!c.seal && s.tier >= 6 && wins(s, 9) >= 100, 'Requires Necro and 100 S9 victories, or the seal is already owned.');
    debit('buttons', config.sealButtons, 'expedition-seal'); c.seal = true; return done('Expedition seal earned. S10 is now available to purchase.');
  }
  if (/^buy-s(?:[5-9]|10)$/.test(name)) {
    const t = Number(name.slice(5)), row = config.snowmen.find((r) => r.tier === t);
    requireThat(!s.owned[t], 'This snowman is already owned.');
    requireThat(s.owned[t - 1] && wins(s, t - 1) >= 100, 'Requires 100 victories against the preceding snowman.');
    const type = t <= 6 ? 'yellow' : t <= 8 ? 'diamond' : 'necro';
    requireThat(c.recipes[type] && (t !== 10 || c.seal), t === 10 ? 'Obtain the expedition seal and Necro recipe.' : `Learn the ${type} recipe first.`);
    spendSnow(row.snowPrice, `S${t}-purchase`); s.owned[t] = true; s.milestones[`purchaseS${t}`] ??= s.now;
    return done(`Snowman ${t} unlocked. Effective ammunition: ${row.ammo.join(', ')}.`);
  }
  const shovel = config.shovels.find((x) => name === `buy-${x.id}-shovel`);
  if (shovel) {
    requireThat(s.tier === shovel.previous && wins(s, shovel.winsTier) >= 100, `Requires previous shovel and 100 S${shovel.winsTier} victories.`);
    requireThat(s.wallet.snow >= shovel.snow && s.wallet.buttons >= shovel.buttons, 'Not enough snow or Buttons for this trade.');
    const previousRate = ctx.rate(s);
    spendSnow(shovel.snow, `${shovel.id}-shovel`); debit('buttons', shovel.buttons, `${shovel.id}-shovel`);
    s.tier = shovel.tier; s.milestones[`${shovel.id}Shovel`] ??= s.now;
    c.supply.credit = Math.min(c.supply.credit, previousRate * 3600 * config.supplyCreditHours * config.supplyPlans[c.supply.plan] / 100);
    return done(`${shovel.id} shovel acquired: ${shovel.rate} snow/second.`);
  }
  const coat = config.coats.find((x) => name === `buy-${x.id}-coat`);
  if (coat) {
    requireThat(s.tier >= coat.shovel && !c[coat.id] && (coat.id !== 'graveward' || c.expedition), 'Obtain the required shovel and preceding coat first, or this coat is already owned.');
    const before = ctx.maxHp(s); spendSnow(coat.snow, `${coat.id}-coat`); c[coat.id] = true;
    s.playerHp += Math.max(0, ctx.maxHp(s) - before);
    return done(`Maximum HP is now ${ctx.maxHp(s)}. No fight was reset.`);
  }
  const recipe = Object.entries(config.ammo).find(([type, a]) => a.recipe && name === `buy-${type}-recipe`);
  if (recipe) {
    const [type, a] = recipe;
    requireThat(s.tier >= a.shovel && !c.recipes[type], 'Obtain the required shovel first, or this recipe is already known.');
    spendSnow(a.recipe, `${type}-recipe`); c.recipes[type] = true; return done(`${type} recipe learned.`);
  }
  if (name === 'buy-ammo') {
    const [type, duration] = String(q).split('.'), a = ammo(s, type, ctx.rules, ctx.emporium);
    requireThat(a?.unlocked, 'Unlock this ammunition first.');
    const n = { '10m': 200, '1h': 1200, '4h': 4800, batch: 100 }[duration];
    requireThat(n, 'Choose a displayed ammunition duration.');
    purchase(s, type, n, ctx); s.equipped = type; c.supply.type = type;
    return done(`Bought and equipped ${n} ${type} attacks for ${(n * a.snow).toLocaleString('en-US')} snow.`);
  }
  if (name === 'supply-plan') {
    requireThat(Object.hasOwn(config.supplyPlans, q), 'Choose Off, Save, Balanced or Push.');
    if (c.supply.plan !== q) { c.supply.credit = 0; c.supply.remainder = 0; }
    c.supply.plan = q;
    return done(`Supply plan: ${q}. ${config.supplyPlans[q]}% of new snow; existing wallet is not a spending budget.`);
  }
  if (name === 'supply-type') {
    requireThat(ammo(s, q, ctx.rules, ctx.emporium)?.unlocked, 'Learn that ammunition first.');
    c.supply.type = q;
    if (available(s, q, ctx.rules, ctx.emporium)) s.equipped = q;
    return done(`Selected ${q}. The supply plan uses it; stocked ammunition is equipped immediately.`);
  }
  if (name === 'supply-reserve') {
    requireThat(['0', '1000000', '10000000', '50000000'].includes(String(q)), 'Choose a displayed wallet reserve.');
    c.supply.reserve = Number(q); return done(`Supply reserve set to ${Number(q).toLocaleString('en-US')} snow.`);
  }
  if (name === 'continue-farming') {
    requireThat(c.awards.story && !s.trial, 'Complete the main story and leave any trial first.');
    c.farming = true; ctx.startCombat(s); return done('Optional farming resumed. Your completion remains saved.');
  }
  return { handled: false };
}
module.exports = { config, ensure, character, ammo, available, purchase, accrue, restock, allowed, award, milestones, finishTrial, action, costTo, emptyRecord, validate };

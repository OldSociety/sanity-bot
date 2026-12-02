const C = require('./campaign');
const schema = [
  'CREATE TABLE IF NOT EXISTS WinterCampaignAwards (guildId TEXT NOT NULL,userId TEXT NOT NULL,season TEXT NOT NULL,award TEXT NOT NULL,gameAt INTEGER NOT NULL,awardedAt INTEGER NOT NULL,PRIMARY KEY(guildId,userId,season,award))',
  'CREATE TABLE IF NOT EXISTS BadgeOwnership (guildId VARCHAR(255) NOT NULL,userId VARCHAR(255) NOT NULL,badgeId VARCHAR(255) NOT NULL,sourceEventId VARCHAR(255) NOT NULL,awardedAt DATETIME NOT NULL,PRIMARY KEY(guildId,userId,badgeId))'
];
async function hydrate(s, query, identity) {
  const c = C.ensure(s);
  const owned = await query('SELECT characterId FROM WinterPlaytestCharacterUnlocks WHERE guildId=$guild AND userId=$user', identity);
  const badges = await query('SELECT badgeId FROM BadgeOwnership WHERE guildId=$guild AND userId=$user', identity);
  const awards = await query('SELECT award,gameAt,awardedAt FROM WinterCampaignAwards WHERE guildId=$guild AND userId=$user AND season=$season', { ...identity, season: C.config.season });
  const permanent = awards.filter(a=>!a.award.startsWith('trial-'));
  if (permanent.length) c.lifetimeAwards = Object.fromEntries(permanent.map(a=>[a.award,{gameAt:a.gameAt,awardedAt:a.awardedAt}]));
  for (const p of C.config.characters) {
    // Exact known legacy IDs only. Snowball Fight ownership stays independent.
    if (owned.some((r) => r.characterId === p.id) || badges.some((r) => r.badgeId === `${C.config.season}:${p.id}`)) c.characters[p.id] ||= { legacy: true };
    if (awards.some((r) => r.award === `trial-${p.id}`)) c.trials[p.id] = { ...c.trials[p.id], won: true, paid: true };
  }
}
async function refundTraining(s, query, identity, run) {
  const c = C.ensure(s);
  if (!c.trainingUpgradePending) return;
  let cursor = s.ledger.sources['training:sweat:spent'] || 0, refund = 0;
  let levels = Object.fromEntries(['strength','accuracy','defense','special'].map(k=>[k,s[k]]));
  const receipts = cursor ? await query('SELECT beforeState,afterState FROM WinterPlaytestInteractions WHERE guildId=$guild AND userId=$user AND runId IS $run AND outcome=\'ok\' AND action LIKE \'train-%\' AND rowid > COALESCE((SELECT MAX(rowid) FROM WinterPlaytestInteractions WHERE guildId=$guild AND userId=$user AND runId IS $run AND action=\'restart-confirm\' AND outcome=\'ok\'),0) ORDER BY rowid DESC', { ...identity, run }) : [];
  for (const receipt of receipts) {
    if (!cursor) break;
    const before = JSON.parse(receipt.beforeState), after = JSON.parse(receipt.afterState);
    const a = after.ledger?.sources?.['training:sweat:spent'] || 0, b = before.ledger?.sources?.['training:sweat:spent'] || 0;
    if (a !== cursor || b >= a || Object.keys(levels).some(k=>after[k]!==levels[k])) continue;
    const skills = ['strength', 'accuracy', 'defense', 'special'].filter((k) => after[k] === before[k] + 1);
    if (skills.length !== 1 || ['strength', 'accuracy', 'defense', 'special'].some((k) => k !== skills[0] && after[k] !== before[k])) break;
    refund += Math.max(0, a - b - after[skills[0]]);
    cursor = b;
    levels = Object.fromEntries(Object.keys(levels).map(k=>[k,before[k]]));
  }
  if (!cursor && refund) require('./game').change(s, 'sweat', refund, 'verified-training-refund');
  c.trainingRefund = { status: cursor ? 'History incomplete; levels and balances preserved without guessed refund' : 'Verified', amount: cursor ? 0 : refund };
  delete c.trainingUpgradePending;
}
async function persist(s, query, identity, now, run) {
  const c = C.ensure(s);
  C.milestones(s);
  for (const [award, value] of Object.entries(c.awards)) {
    await query('INSERT OR IGNORE INTO WinterCampaignAwards VALUES ($guild,$user,$season,$award,$game,$at)', { ...identity, season: C.config.season, award, game: value.gameAt ?? s.now, at: now });
    if (!award.startsWith('trial-')) await badge(`${C.config.season}:${award}`);
  }
  for (const p of C.config.characters) if (c.characters[p.id]) {
    await query('INSERT OR IGNORE INTO WinterPlaytestCharacterUnlocks VALUES ($guild,$user,$character,$at,$run)', { ...identity, character: p.id, at: now, run });
    await badge(`${C.config.season}:${p.id}`);
  }
  async function badge(id) {
    await query('INSERT OR IGNORE INTO BadgeOwnership (guildId,userId,badgeId,sourceEventId,awardedAt) VALUES ($guild,$user,$badge,$season,$at)', { ...identity, badge: id, season: C.config.season, at: new Date(now).toISOString() });
  }
}
module.exports = { schema, hydrate, refundTraining, persist };

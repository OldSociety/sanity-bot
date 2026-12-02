// Stage availability follows earned progress, not which diagnostic bookmark ran.
function chapterTwo(state) {
  return state.chapter >= 2 && Boolean(state.owned[3]);
}
function prepareChapterTwo(state) {
  if (!chapterTwo(state)) return;
  state.tiers[3] ||= {
    wins: 0,
    losses: 0,
    attacks: 0,
    hits: 0,
    enemyAttacks: 0,
    enemyHits: 0,
    red: 0,
    regular: 0,
    ice: 0
  };
  state.buttonRng ||= (state.rng ^ 0x9e3779b9) >>> 0 || 1;
}
function nextGoal(state, rules, s4) {
  if (state.chapter === 0 || !state.owned[1]) return null;
  if (!state.owned[2])
    return state.tiers[1].wins < 100
      ? `Snowman 2: ${state.tiers[1].wins}/100 victories against Snowman 1.`
      : 'Snowman 2 is ready to unlock at /snow shop.';
  if (!state.owned[3])
    return state.tiers[2].wins < 100
      ? `Snowman 3: ${state.tiers[2].wins}/100 victories against Snowman 2, then ${
          rules.snowmen[2].snowPrice / rules.diamondSnowCost
        } diamonds at /snow shop.`
      : `Snowman 3 is ready at /snow shop for ${
          rules.snowmen[2].snowPrice / rules.diamondSnowCost
        } diamonds.`;
  if (!state.owned[4])
    return (state.tiers[3]?.wins || 0) < s4.requiredS3Wins
      ? `Snowman 4: ${state.tiers[3]?.wins || 0}/${
          s4.requiredS3Wins
        } victories against Snowman 3, then ${s4.priceDiamonds} diamonds at /snow shop.`
      : `Snowman 4 is ready at /snow shop for ${s4.priceDiamonds} diamonds. Fireballs can damage it.`;
  if (state.tier < 4)
    return 'Keep throwing to earn sapphire Buttons. Visit /snow emporium for the next trade.';
  const c = require('./campaign').ensure(state);
  if (c.awards.story) return 'Winter War complete. Visit Finale for your recap, optional farming and four-character epilogue.';
  const next = rules.snowmen.find((r) => r.tier >= 5 && !state.owned[r.tier]);
  if (!next) return `S10: ${state.tiers[10]?.wins || 0}/100 victories for the finale. Use Necro ammunition.`;
  const t = next.tier, recipe = t <= 6 ? 'yellow' : t <= 8 ? 'diamond' : 'necro';
  if (recipe === 'diamond' && state.tier < 5) return `Diamond shovel: S5 ${state.tiers[5]?.wins || 0}/100; ${state.wallet.buttons}/10,000 Buttons and ${state.wallet.snow}/250,000,000 snow. Visit Expedition.`;
  if (recipe === 'necro' && state.tier < 6) return `Necro shovel: S7 ${state.tiers[7]?.wins || 0}/100; ${state.wallet.buttons}/10,000 Buttons and ${state.wallet.snow}/1,500,000,000 snow. Visit Expedition.`;
  if (!c.recipes[recipe]) return `Learn the ${recipe} recipe in Expedition, then craft and equip ammunition in Supplies.`;
  if ((state.tiers[t - 1]?.wins || 0) < 100) return `S${t}: ${state.tiers[t - 1]?.wins || 0}/100 victories against S${t - 1}. Use ${recipe} ammunition, then visit Expedition.`;
  if (t === 10 && !c.seal) return `Expedition seal: ${state.wallet.buttons}/7,000 Buttons; S9 cleared. Visit Expedition.`;
  return `S${t} is ready in Expedition: ${state.wallet.snow}/${next.snowPrice} snow. Characters lists your parallel unlock paths.`;
}
module.exports = { chapterTwo, prepareChapterTwo, nextGoal };

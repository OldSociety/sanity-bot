const { EmbedBuilder, ButtonBuilder, ButtonStyle, ActionRowBuilder, AttachmentBuilder } = require('discord.js');
const path = require('node:path');
const C = require('./campaign');
const money = (n) => Number(n || 0).toLocaleString('en-US');
const rows = (items) => Array.from({ length: Math.ceil(items.length / 5) }, (_, i) => new ActionRowBuilder().addComponents(items.slice(i * 5, i * 5 + 5)));
function viewFor(action) {
  if (action === 'trial-leave') return null;
  if (action === 'supply-reserves' || action === 'supply-reserve') return 'supply-reserves';
  if (/^(supplies|supply-|buy-ammo)/.test(action)) return 'supplies';
  if (/^(characters|collection|character-)/.test(action)) return 'characters';
  if (/^trial/.test(action)) return 'trial';
  if (/^(expedition|buy-(?:s[5-9]|s10|diamond|necro|yellow|expedition|graveward|seal))/.test(action)) return 'expedition';
  if (['finale', 'continue-farming'].includes(action)) return 'finale';
  return null;
}
function render(receipt, userId, M) {
  const s = receipt.state, c = C.ensure(s), action = receipt.displayAction || receipt.action;
  let view = viewFor(action);
  if (s.trial && ['capture', 'throw'].includes(action)) view = 'trial';
  if (!view || !s.oldStone || s.tutorialStage || s.jacketIntroPending) return null;
  const closed = receipt.run && receipt.run.status !== 'active';
  const button = (action, label, quantity = '1', disabled = false, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(`snow:${userId}:pt:${receipt.run?.run ?? 'normal'}:${action}:${quantity}`).setLabel(label).setStyle(style).setDisabled(Boolean(disabled));
  const embed = new EmbedBuilder().setColor(0x67b5d4).setTitle({ characters: 'Winter characters', supplies: 'Ammunition and supply plan', expedition: 'Expedition trades', trial: 'Character trial', finale: 'Winter War finale', 'supply-reserves': 'Supply wallet reserve' }[view]);
  const controls = [], files = [];
  if (receipt.message) embed.setDescription(receipt.message.slice(0, 3500));
  if (view === 'characters') {
    for (const item of C.config.characters) {
      const p = C.character(s, item.id);
      embed.addFields({ name: `${p.name} · ${p.status}${c.equippedCharacter === p.id ? ' · Selected' : ''}`, value: `${p.requirement}\nVisit ${p.host === 'train' ? 'Gym' : p.host}. First trial win: 100 Sweat once. Claim: permanent Winter badge and cosmetic portrait.` });
      controls.push(button('trial-start', `${p.name} · Trial`, p.id, !p.ready || s.trial));
      controls.push(button(p.owned ? 'character-equip' : 'character-claim', `${p.name} · ${p.owned ? 'Select' : 'Claim'}`, p.id, !p.owned && !p.claimable, p.owned ? ButtonStyle.Success : ButtonStyle.Secondary));
    }
    embed.addFields({ name: 'Four-character collection', value: `${Object.keys(c.characters).length}/4 owned. Selection changes appearance only. N’norah’c is a separate secret discovery.` });
    if (c.equippedCharacter) {
      const p = C.character(s, c.equippedCharacter);
      files.push(new AttachmentBuilder(path.join(__dirname, '../../../assets/badges/Winter', p.asset), { name: p.asset }));
      embed.setThumbnail(`attachment://${p.asset}`);
    }
  } else if (view === 'trial') {
    if (!s.trial) { embed.setDescription('Choose a ready trial from Characters.'); controls.push(button('characters', 'Characters')); }
    else {
      const p = C.character(s, s.trial.id);
      embed.setTitle(`${p.name} · ${s.trial.status}`).addFields({ name: 'Fight', value: `You: ${s.playerHp.toFixed(1)}/${M.maxHp(s)} HP\n${p.name}: ${s.enemyHp.toFixed(1)}/${p.hp} HP\nAccuracy: ${((s.penalized ? M.rules.defeatedAccuracy : M.rules.playerAccuracy + s.accuracy * M.rules.accuracyPerLevel) * 100).toFixed(1)}%\nEquipment: ${s.equipped}` },
        { name: 'Your snowman fight is paused', value: 'Gathering and passive Sweat continue. No Buttons or snowman victories during trials. Leave restores your saved fight without healing.' });
      files.push(new AttachmentBuilder(path.join(__dirname, '../../../assets/badges/Winter', p.asset), { name: p.asset })); embed.setThumbnail(`attachment://${p.asset}`);
      controls.push(button('trial', 'Refresh'), button('trial-retry', 'Retry', '1', s.trial.status !== 'defeated'), button('trial-leave', 'Cancel', '1', false, ButtonStyle.Danger), button('supplies', 'Supplies'), button('characters', 'Characters'));
      if (p.claimable && !p.owned) controls.push(button('character-claim', `Claim ${p.name}`, p.id));
    }
  } else if (view === 'supplies') {
    const p = c.supply, a = C.ammo(s, p.type, M.rules, M.emporium);
    embed.addFields({ name: 'Supply plan', value: `${p.plan}: ${C.config.supplyPlans[p.plan]}% of new ordinary snow. Reserve ${money(p.reserve)} snow.\nAuthorized budget ${money(p.credit)} snow; initial budget is zero. Buys 100 attacks when funded, then resumes the chosen ammo.` },
      { name: 'Selected ammunition', value: `${p.type}: ${a?.damage || 0} base damage, +${s.special}% SPC; ${money(a?.snow)} snow/attempt${a?.yellowResource ? ` + ${a.yellowResource} Yellow` : ''}${a?.souls ? ` + ${a.souls} Soul` : ''}.\n${money(a ? Math.floor(s.wallet[a.resource] / a.units) : 0)} attacks stocked. Durations assume uninterrupted firing every 3 seconds. Exact purchases below require the full quantity.` });
    const types = ['spicy', 'fire', 'ice', 'yellow', 'diamond', 'necro'].filter((t) => C.ammo(s, t, M.rules, M.emporium)?.unlocked);
    for (const t of types) controls.push(button('supply-type', t[0].toUpperCase() + t.slice(1), t, false, t === p.type ? ButtonStyle.Success : ButtonStyle.Secondary));
    for (const [duration, n] of [['10m', 200], ['1h', 1200], ['4h', 4800]]) controls.push(button('buy-ammo', `${duration} · ${money((a?.snow || 0) * n)} snow`, `${p.type}.${duration}`, !a?.unlocked || s.wallet.snow < a.snow * n || s.wallet.yellowResource < (a.yellowResource || 0) * n || s.wallet.souls < (a.souls || 0) * n));
    for (const plan of Object.keys(C.config.supplyPlans)) controls.push(button('supply-plan', plan[0].toUpperCase() + plan.slice(1), plan, false, p.plan === plan ? ButtonStyle.Primary : ButtonStyle.Secondary));
    controls.push(button('supply-reserves', 'Set Reserve'));
  } else if (view === 'supply-reserves') {
    embed.setDescription('The supply plan never spends snow below this reserve. A budget is still required; changing reserve does not authorize spending old savings.');
    for (const n of [0, 1000000, 10000000, 50000000]) controls.push(button('supply-reserve', `${money(n)} snow`, String(n), false, c.supply.reserve === n ? ButtonStyle.Primary : ButtonStyle.Secondary));
    controls.push(button('supplies', 'Back to Supplies'));
  } else if (view === 'expedition') {
    const wares = [];
    const add = (action, label, ready, requirement) => { wares.push(`**${label}** — ${requirement}`); controls.push(button(action, label, '1', !ready)); };
    for (const [type, a] of Object.entries(C.config.ammo)) if (a.recipe && !c.recipes[type]) add(`buy-${type}-recipe`, `${type} recipe · ${money(a.recipe)}`, s.tier >= a.shovel && s.wallet.snow >= a.recipe, `shovel tier ${a.shovel}; ${money(a.recipe)} snow`);
    for (const t of C.config.shovels) if (s.tier === t.previous) add(`buy-${t.id}-shovel`, `${t.id} shovel`, (s.tiers[t.winsTier]?.wins || 0) >= 100 && s.wallet.snow >= t.snow && s.wallet.buttons >= t.buttons, `S${t.winsTier} ${s.tiers[t.winsTier]?.wins || 0}/100; ${money(t.snow)} snow + ${money(t.buttons)} Buttons; ${money(t.rate)}/sec`);
    for (const coat of C.config.coats) if (!c[coat.id]) add(`buy-${coat.id}-coat`, `${coat.id} coat · ${coat.maxHp} HP`, s.tier >= coat.shovel && s.wallet.snow >= coat.snow && (coat.id !== 'graveward' || c.expedition), `shovel tier ${coat.shovel}; ${money(coat.snow)} snow`);
    const next = C.config.snowmen.find((r) => !s.owned[r.tier]);
    if (next) { const type = next.tier <= 6 ? 'yellow' : next.tier <= 8 ? 'diamond' : 'necro'; add(`buy-s${next.tier}`, `S${next.tier} · ${money(next.snowPrice)}`, Boolean(c.recipes[type] && s.owned[next.tier - 1] && (s.tiers[next.tier - 1]?.wins || 0) >= 100 && s.wallet.snow >= next.snowPrice && (next.tier !== 10 || c.seal)), `S${next.tier - 1} ${s.tiers[next.tier - 1]?.wins || 0}/100; ${type} recipe; ${money(next.snowPrice)} snow${next.tier === 10 ? '; expedition seal' : ''}`); }
    if (!c.seal) add('buy-seal', 'Expedition seal · 7,000 Buttons', s.tier >= 6 && (s.tiers[9]?.wins || 0) >= 100 && s.wallet.buttons >= C.config.sealButtons, `Necro; S9 ${s.tiers[9]?.wins || 0}/100; 7,000 Buttons`);
    embed.addFields({ name: 'Available path and trades', value: wares.join('\n').slice(0, 1024) || 'All expedition trades completed.' });
    controls.push(button('shop', 'Requia’s Shop'));
  } else if (view === 'finale') {
    embed.addFields({ name: 'Main story', value: c.awards.story ? 'Winter War complete. Your completion badge is permanent.' : `${c.lifetimeAwards?.story ? 'Your earlier completion and badge remain permanently owned. ' : ''}Current run S10 victories: ${s.tiers[10]?.wins || 0}/100. Earn the expedition seal, then defeat S10.` },
      { name: 'Collection epilogue', value: c.awards['full-roster'] || c.lifetimeAwards?.['full-roster'] ? 'Your four companions gather for the full-roster epilogue. Collection title earned permanently.' : `${Object.keys(c.characters).length}/4 characters owned; complete the main story and claim all four to see the epilogue.` },
      { name: 'Soup Kitchen', value: `${((s.foodDonatedTenths || 0) / 10).toFixed(1)} lb donated; epilogue at 50 lb, title at 100 lb.` });
    if (c.awards.story) controls.push(button('continue-farming', 'Continue Optional Farming', '1', s.trial));
  }
  if (view !== 'trial') controls.push(button('expedition', 'Expedition'), button('characters', 'Characters'), button(s.trial ? 'trial' : 'throw', s.trial ? 'Return to Trial' : 'Throw'));
  if (controls.length > 25) throw Error('Campaign controls exceed Discord capacity.');
  embed.setFooter({ text: `Snow ${money(s.wallet.snow)} · Diamonds ${money(s.wallet.diamonds)} · Sweat ${money(s.wallet.sweat)} · Buttons ${money(s.wallet.buttons)} · Yellow ${money(s.wallet.yellowResource)} · Souls ${money(s.wallet.souls)}` });
  return { content: '', embeds: [embed], components: closed ? [] : rows(controls), files, allowedMentions: { parse: [] } };
}
function enhance(output, receipt, userId, M, view) {
  const s = receipt.state;
  if (view === 'throw' && ['spicy','fire','yellow','diamond','necro'].includes(s.equipped)) {
    const controls = output.components.find(row => row.components.some(b => b.data.custom_id.includes(':equip-')));
    if (controls && controls.components.length < 5) controls.addComponents(new ButtonBuilder()
      .setCustomId(`snow:${userId}:pt:${receipt.run?.run ?? 'normal'}:equip-${s.equipped}:1`)
      .setLabel(s.equipped[0].toUpperCase() + s.equipped.slice(1)).setStyle(ButtonStyle.Success)
      .setDisabled(!M.ammoAvailable(s, s.equipped)));
  }
  if (s.oldStone && !s.owned[3] && s.strength >= 3 && !s.tutorialStage) {
    const goal = output.embeds[0].data.fields?.find(f => f.name === 'Next goal' || f.name === 'Your path');
    if (goal) goal.value += '\nOpen `/snow supplies` for duration purchases and an optional idle restocking plan. Balanced reserves 50% of new snow for ammunition.';
  }
  const contextual = C.config.characters.find(p => p.host === view);
  if (contextual && s.oldStone && !s.tutorialStage && !(receipt.run && receipt.run.status !== 'active')) {
    const p = C.character(s, contextual.id);
    if (p.invited || p.owned) {
      output.embeds[0].addFields({ name: `${p.name} · ${p.status}`, value: `${p.requirement}\nCharacters keeps your trial, permanent claim and portrait selection together.` });
      if (!s.recipeDraft?.ingredients.length && !['ingredient','mix','recipe-cancel'].includes(receipt.action)) {
        const name = p.claimable && !p.owned ? 'character-claim' : p.ready && !p.won && !s.trial ? 'trial-start' : 'characters';
        const control = new ButtonBuilder().setCustomId(`snow:${userId}:pt:${receipt.run?.run ?? 'normal'}:${name}:${name === 'characters' ? '1' : p.id}`)
          .setLabel(name === 'character-claim' ? `Claim ${p.name}` : name === 'trial-start' ? `${p.name} Trial` : 'Characters').setStyle(ButtonStyle.Secondary);
        if (output.components.length < 5) output.components.push(new ActionRowBuilder().addComponents(control));
      }
    }
  }
  if (!s.owned[3] || (s.gymEntered && s.strength < 3) || s.tutorialStage || s.jacketIntroPending || (receipt.run && receipt.run.status !== 'active') || ['admin', 'restart', 'kitchen'].includes(view) || ['ingredient', 'mix', 'recipe-cancel'].includes(receipt.action)) return output;
  const button = (name, label) => new ButtonBuilder().setCustomId(`snow:${userId}:pt:${receipt.run?.run ?? 'normal'}:${name}:1`).setLabel(label).setStyle(ButtonStyle.Secondary);
  const existingIds = new Set(output.components.flatMap(row => row.components.map(b => b.data.custom_id)));
  const links = [button('expedition', 'Expedition'), button('characters', 'Characters'), button('supplies', 'Supplies'), button('finale', 'Finale')].filter(b => !existingIds.has(b.data.custom_id));
  const last = output.components.at(-1);
  if (last && last.components.length + links.length <= 5) last.addComponents(links);
  else if (output.components.length < 5) {
    const newRow = new ActionRowBuilder().addComponents(links);
    if (last?.components.some((b) => b.data.label === 'Refresh')) output.components.splice(output.components.length - 1, 0, newRow);
    else output.components.push(newRow);
  }
  if (s.campaign?.equippedCharacter && ['status', 'throw'].includes(view)) {
    const p = C.character(s, s.campaign.equippedCharacter);
    const name = `player-${p.asset}`;
    output.files ||= [];
    output.files.push(new AttachmentBuilder(path.join(__dirname, '../../../assets/badges/Winter', p.asset), { name }));
    output.embeds[0].setAuthor({ name: `${p.name} · selected portrait`, iconURL: `attachment://${name}` });
  }
  if (view === 'throw' && s.owned[1]) output.embeds[0].addFields({ name: 'Ammunition and recovery', value: `${s.equipped} equipped. ${s.penalized ? 'Defeated accuracy: 35%. Refresh Throw to restore trained accuracy.' : 'Normal trained accuracy.'} Supplies offers late ammunition, duration purchases and automatic restocking.` });
  if (receipt.offline) output.embeds[0].addFields({ name: 'While you were away', value: `${Math.floor(receipt.offline.elapsedMs / 60000)} minutes credited. Snow +${money(receipt.offline.snow)}, Sweat +${money(receipt.offline.sweat)}, Buttons +${money(receipt.offline.buttons)} (net). ${receipt.offline.wins} wins / ${receipt.offline.losses} losses.` });
  return output;
}
module.exports = { render, enhance, viewFor };

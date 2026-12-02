// Deterministic offline player policy. Uses only public game actions; no grants,
// fabricated victories, free equipment, infinite ammo or diagnostic bookmarks.
function policy(M, { training = 'balanced', supply = 'balanced', collection = false, manualDuration = '10m' } = {}) {
  const C = M.campaign;
  const move = (s, name, q, extra) => M.action(s, name, q, { shopCurrency: 'diamonds', ...extra });
  function enough(s, snow) {
    if (s.wallet.snow < snow) M.settle(s, s.now + Math.ceil((snow - s.wallet.snow) * 1000 / M.rate(s)));
  }
  function diamonds(s, needed) {
    if (s.wallet.snow < Math.max(0, needed - s.wallet.diamonds) * 1000) return false;
    while (s.wallet.diamonds < needed) { const n = needed - s.wallet.diamonds; move(s, 'diamonds-convert', n >= 100 ? '100' : n >= 10 ? '10' : '1'); }
    return true;
  }
  function tutorial(seed) {
    const s = M.fresh('chapter0', seed); s.liveRules = true; s.tutorialFlow = 2;
    for (let i=0;i<5;i++){enough(s,10);move(s,'craft','1');move(s,'attack');}
    move(s,'shop-help');move(s,'shop');move(s,'beg');move(s,'shop');move(s,'buy-snowman');move(s,'throw');
    for(let i=0;i<3;i++){enough(s,10);move(s,'craft','1');move(s,'attack');}
    move(s,'kitchen');for(let i=0;i<3;i++)move(s,'pepper');move(s,'mix');move(s,'shop');
    while(s.roughHp>0)move(s,'attack-spicy');
    enough(s,1000);diamonds(s,1);move(s,'buy-sturdy');move(s,'throw');
    while(!s.gymUnlocked){M.settle(s,s.now+3000);if(s.now>3600000)throw Error('Tutorial first victory stalled.');}
    move(s,'train');move(s,'train-strength');move(s,'train-strength');move(s,'shop');
    enough(s,Math.max(0,1-s.wallet.diamonds)*1000);diamonds(s,1);move(s,'buy-old-stone');
    move(s,'supply-type','red');move(s,'supply-plan',supply);move(s,'throw');
    return s;
  }
  function visit(s) {
    const c = s.campaign, wins = n => s.tiers[n]?.wins || 0;
    // Tutorials are genuinely completed above; later state is always earned.
    if (s.trial) { if(s.trial.status !== 'active')move(s,'trial-leave'); else return; }
    if(s.strength>=25&&!s.ironMaterial)move(s,'lift');
    const target = training==='strength' ? [['strength',100],['accuracy',25],['defense',25],['special',50],['defense',50]]
      : [['strength',25],['accuracy',25],['defense',25],['special',25],['strength',50],['defense',50],['special',50],...(collection?[['strength',100]]:[['accuracy',50],['strength',100]])];
    for(const [stat,level] of target){ while(s[stat]<level && s.wallet.sweat >= s[stat]+1)move(s,`train-${stat}`); if(s[stat]<level)break; }
    if(s.strength>=25&&!s.ironMaterial)move(s,'lift');
    if(s.strength>=50&&!s.lift50Completed)move(s,'lift');
    if(s.strength>=75&&!s.lift75Completed)move(s,'lift');
    if(s.strength>=100&&!s.lift100Completed)move(s,'lift');
    if(s.tier===2&&s.ironMaterial&&diamonds(s,1000))move(s,'iron');
    if(!s.owned[2]&&wins(1)>=100)move(s,'buy-s2');
    if(!s.owned[3]&&wins(2)>=100&&diamonds(s,3000))move(s,'buy-s3');
    if(s.tier>=3&&!s.jacketOwned){move(s,'throw');move(s,'buy-jacket');}
    if(s.jacketOwned&&!s.fireFlowerOwned&&s.wallet.buttons>=10)move(s,'buy-fire-flower');
    if(s.fireFlowerOwned&&!s.reinforcedJacketOwned&&s.wallet.buttons>=200)move(s,'buy-reinforced-jacket');
    if(s.reinforcedJacketOwned&&!s.soupKitchenOwned&&s.wallet.buttons>=2000)move(s,'buy-soup-kitchen');
    if(s.soupKitchenOwned&&s.tier===3&&!s.goldenIdolOwned&&s.wallet.buttons>=5000)move(s,'buy-golden-idol');
    if(s.goldenIdolOwned&&s.tier===3)move(s,'buy-golden-shovel');
    if(s.owned[3]&&!s.owned[4]&&wins(3)>=100&&diamonds(s,8000))move(s,'buy-s4');
    if(s.tier===4&&wins(5)>=100&&s.wallet.buttons>=10000&&s.wallet.snow>=250000000)move(s,'buy-diamond-shovel');
    if(s.tier===5&&wins(7)>=100&&s.wallet.buttons>=10000&&s.wallet.snow>=1500000000)move(s,'buy-necro-shovel');
    for(const [type,a]of Object.entries(C.config.ammo))if(a.recipe&&s.tier>=a.shovel&&!c.recipes[type]&&s.wallet.snow>=a.recipe)move(s,`buy-${type}-recipe`);
    for(const coat of C.config.coats)if(!c[coat.id]&&s.tier>=coat.shovel&&s.wallet.snow>=coat.snow&&(coat.id!=='graveward'||c.expedition))move(s,`buy-${coat.id}-coat`);
    if(s.tier>=6&&wins(9)>=100&&!c.seal&&s.wallet.buttons>=7000)move(s,'buy-seal');
    for(const row of C.config.snowmen){
      const type=row.tier<=6?'yellow':row.tier<=8?'diamond':'necro';
      // Save the next shovel before the optional early S6/S8 purchase.
      if(row.tier===6&&s.tier<5||row.tier===8&&s.tier<6)continue;
      if(!s.owned[row.tier]&&s.owned[row.tier-1]&&wins(row.tier-1)>=100&&c.recipes[type]&&s.wallet.snow>=row.snowPrice&&(row.tier!==10||c.seal))move(s,`buy-s${row.tier}`);
    }
    const type = c.recipes.necro?'necro':c.recipes.diamond?'diamond':c.recipes.yellow?'yellow':s.fireFlowerOwned?'fire':'spicy';
    if(c.supply.type!==type)move(s,'supply-type',type);
    if(supply==='off'){
      const a=C.ammo(s,type,M.rules,M.emporium);
      const budget=s.wallet.snow*0.5;
      const quantities=manualDuration==='adaptive'?[['4h',4800],['1h',1200],['10m',200]]:[['10m',200]];
      const choice=a&&quantities.find(([,n])=>budget>=a.snow*n&&s.wallet.yellowResource>=(a.yellowResource||0)*n&&s.wallet.souls>=(a.souls||0)*n);
      if(choice)move(s,'buy-ammo',`${type}.${choice[0]}`);
    }
    if(collection){
      for(const p of C.config.characters){const st=C.character(s,p.id);if(st.claimable&&!st.owned)move(s,'character-claim',p.id);}
      const p=C.config.characters.map(p=>C.character(s,p.id)).find(p=>p.ready&&!p.won);
      if(p){move(s,'trial-start',p.id);return;}
    }
    if(c.awards.story){C.milestones(s);return;}
    const targetTier=Object.keys(s.owned).map(Number).filter(n=>s.owned[n]).sort((a,b)=>b-a)[0];
    if(s.target!==targetTier)move(s,`select-s${targetTier}`);else move(s,'throw');
    s.lastPolicyVisit=s.now;
  }
  return {tutorial,visit};
}
module.exports={policy};

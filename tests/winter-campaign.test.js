const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Sequelize } = require('sequelize');
const M = require('../services/winter/game/game');
const C = require('../services/winter/game/campaign');
const { createStore } = require('../services/winter/game/saved-progress');
const { screen } = require('../services/winter/game/screens');
const HOUR = 3600000;
function funded() {
  const s = M.fresh('s3', 314159);
  s.liveRules = true; s.spicyShopGiftClaimed = true;
  for (const [k,n] of Object.entries({snow:100000000000,diamonds:1000000,buttons:100000,sweat:100000,red:10000,ice:10000})) M.change(s,k,n,'fixture');
  s.emporiumIntroduced = true;
  return s;
}
function clear(s, n) { s.tiers[n].wins = 100; }
function golden(s) {
  M.action(s,'buy-fire-flower'); M.action(s,'buy-reinforced-jacket'); M.action(s,'buy-soup-kitchen'); M.action(s,'buy-golden-idol'); M.action(s,'buy-golden-shovel');
  clear(s,3); M.action(s,'buy-s4'); M.action(s,'buy-yellow-recipe');
}
function late(s) {
  golden(s); clear(s,4); M.action(s,'buy-s5'); clear(s,5); M.action(s,'buy-diamond-shovel');
  M.action(s,'buy-diamond-recipe'); M.action(s,'buy-expedition-coat'); M.action(s,'buy-s6'); clear(s,6); M.action(s,'buy-s7'); clear(s,7);
  M.action(s,'buy-necro-shovel'); M.action(s,'buy-necro-recipe'); M.action(s,'buy-graveward-coat'); M.action(s,'buy-s8'); clear(s,8);
}
async function storeFixture(t, opts={}) {
  const db = new Sequelize({dialect:'sqlite',storage:':memory:',logging:false}); t.after(()=>db.close());
  let now=0, id=0;
  const store=createStore({sequelize:db,clock:()=>now,seed:()=>314159,...opts});
  await store.initialize();
  const run=(action='status', extra={})=>store.execute({guildId:'g',userId:'u',id:`request-${++id}`,action,...extra});
  async function save(s) { s.profileAnchor=now; await db.query('INSERT OR REPLACE INTO WinterPlaytestProfiles VALUES (\'g\',\'u\',$state,$now)',{bind:{state:JSON.stringify(s),now}}); }
  return {db,store,run,save,at:n=>now=n};
}
test('training has per-stat prices, STR25 Endurance and complete SPC prerequisites',()=>{
  const s=funded(); s.strength=25; s.accuracy=0; s.defense=0;
  let before=s.wallet.sweat; M.action(s,'train-defense'); assert.equal(before-s.wallet.sweat,1);
  assert.throws(()=>M.action(s,'train-special'),/STR25/);
  for(let n=0;n<25;n++)M.action(s,'train-accuracy');
  for(let n=1;n<25;n++)M.action(s,'train-defense');
  before=s.wallet.sweat; M.action(s,'train-special'); assert.equal(before-s.wallet.sweat,1); assert.equal(s.special,1); M.validate(s);
});
test('all late purchases have a funded route and cannot be replayed or bypass their gates',()=>{
  const s=funded(); assert.throws(()=>M.action(s,'buy-necro-shovel'),/previous/);
  late(s); assert.equal(s.tier,6); assert.equal(M.rate(s),46656); assert.equal(M.maxHp(s),800);
  const before=structuredClone(s); assert.throws(()=>M.action(s,'buy-necro-shovel'),/previous/); assert.deepEqual(s,before);
  M.action(s,'buy-s9'); assert.throws(()=>M.action(s,'buy-s10'),/100/); clear(s,9); assert.throws(()=>M.action(s,'buy-s10'),/seal/);
  M.action(s,'buy-seal'); M.action(s,'buy-s10'); assert.equal(s.owned[10],true); M.validate(s);
});
test('secondary generation is prospective and exact across segments; supply authorizes only new snow',()=>{
  const s=funded(); golden(s); const a=structuredClone(s), b=structuredClone(s);
  M.settle(a,2*HOUR+1999); for(const at of [1234,3000,HOUR,2*HOUR+1999])M.settle(b,at);
  assert.deepEqual(a,b); assert.equal(a.wallet.yellowResource,2400);
  M.action(a,'supply-type','yellow'); M.action(a,'supply-plan','balanced');
  const old=a.wallet.snow; assert.equal(a.campaign.supply.credit,0);
  M.action(a,'throw'); M.settle(a,a.now+3000); assert.equal(a.wallet.yellow,0); assert(a.wallet.snow>old);
  M.settle(a,a.now+HOUR); assert(a.ledger.sources['ammunition:snow:spent']>=300000); assert(a.campaign.supply.credit>=0); M.validate(a);
});
test('late ammunition obeys effectiveness and SPC scaling; first S10 clear stops retries',()=>{
  const s=funded(); late(s); M.action(s,'buy-s9'); clear(s,9); M.action(s,'buy-seal'); M.action(s,'buy-s10');
  s.strength=100;s.accuracy=100;s.defense=100;s.special=50;
  M.settle(s,2*HOUR); M.action(s,'buy-ammo','necro.1h'); M.action(s,'select-s10');
  s.tiers[10].wins=99; s.enemyHp=100; M.settle(s,s.now+10000);
  assert.equal(s.tiers[10].wins,100);assert(s.campaign.awards.story);assert.equal(s.active,false);
  const wins=s.tiers[10].wins;M.settle(s,s.now+HOUR);assert.equal(s.tiers[10].wins,wins);
  assert.throws(()=>M.action(s,'throw'),/complete/);M.action(s,'continue-farming');assert.equal(s.active,true);
  assert.equal(C.allowed({...s,target:9},'yellow'),false);assert.equal(C.allowed({...s,target:4},'necro'),true);
});
test('four character trials preserve paused HP, never farm Buttons, and award each first win once',()=>{
  const s=funded();late(s);s.strength=100;s.accuracy=100;s.defense=100;s.special=100;s.lift50Completed=true;
  M.action(s,'lift');M.action(s,'lift');M.settle(s,5*HOUR);M.action(s,'buy-ammo','necro.1h');
  M.action(s,'throw');s.playerHp=423;s.enemyHp=321;
  for(const p of C.config.characters){
    const before={hp:s.playerHp,enemy:s.enemyHp,penalty:s.penalized,buttons:s.wallet.buttons,sweat:s.wallet.sweat};
    M.action(s,'trial-start',p.id);const started=s.now;M.settle(s,s.now+600000);
    assert.equal(s.trial.status,'won',p.id);assert.equal(s.wallet.buttons,before.buttons);assert(s.wallet.sweat>=before.sweat+100);
    assert(s.campaign.trials[p.id].paid);M.action(s,'character-claim',p.id);M.action(s,'character-equip',p.id);
    const reward=s.ledger.sources[`trial-${p.id}:sweat:gained`];M.action(s,'trial-leave');assert.equal(s.playerHp,before.hp);assert.equal(s.enemyHp,before.enemy);assert.equal(s.penalized,before.penalty);assert(s.nextPlayerAt>s.now);
    M.action(s,'trial-start',p.id);M.settle(s,s.now+600000);assert.equal(s.ledger.sources[`trial-${p.id}:sweat:gained`],reward);M.action(s,'trial-leave');assert(s.now>started);
  }
  assert.equal(Object.keys(s.campaign.characters).length,4);M.validate(s);
});
test('Hendrix saves a trial win before STR100, and cannot be claimed until the mastery lift',()=>{
  const s=funded();s.strength=50;s.lift50Completed=true;s.campaign.trials.hen={won:true,paid:true};
  assert.throws(()=>M.action(s,'character-claim','hen'),/100/);s.strength=100;M.action(s,'lift');M.action(s,'lift');M.action(s,'character-claim','hen');assert(s.campaign.characters.hen);
});
test('character claims and trial rewards persist through reset, receipts and transaction failure',async t=>{
  let fail=false;const f=await storeFixture(t,{beforeCommit:()=>{if(fail)throw Error('injected failure')}});
  const s=funded();s.strength=100;s.lift50Completed=true;s.lift75Completed=true;s.lift100Completed=true;s.campaign.trials.hen={won:true,paid:true};s.campaign.awards['trial-hen']={gameAt:0};await f.save(s);
  fail=true;await assert.rejects(f.run('character-claim',{quantity:'hen'}),/injected/);
  assert.equal((await f.db.query('SELECT * FROM BadgeOwnership'))[0].length,0);
  fail=false;const input={guildId:'g',userId:'u',id:'claim',action:'character-claim',quantity:'hen'};
  const one=await f.store.execute(input);const two=await f.store.execute(input);assert.deepEqual(one,two);
  assert.equal((await f.db.query("SELECT * FROM BadgeOwnership WHERE badgeId='winter-2026:hen'"))[0].length,1);
  await f.run('restart',{admin:true}); const [rows]=await f.db.query('SELECT state FROM WinterPlaytestProfiles');const token=JSON.parse(rows[0].state).restartToken;
  await f.run('restart-confirm',{admin:true,quantity:token});const fresh=await f.run();assert(fresh.state.campaign.characters.hen);assert(fresh.state.campaign.trials.hen.paid);
  assert.equal(fresh.state.wallet.sweat,0);
});
test('long return commits progress before an interrupted purchase and replays it once',async t=>{
  let fail=true;const f=await storeFixture(t,{beforeCommit:()=>{if(fail)throw Error('final commit interrupted')}});
  const s=funded();await f.save(s);f.at(25*HOUR);
  const input={guildId:'g',userId:'u',id:'long-return',action:'buy-fire-flower'};
  await assert.rejects(f.store.execute(input),/interrupted/);
  const [rows]=await f.db.query('SELECT state,anchor FROM WinterPlaytestProfiles');assert.equal(rows[0].anchor,25*HOUR);assert.equal(JSON.parse(rows[0].state).fireFlowerOwned,undefined);
  assert.equal((await f.db.query('SELECT * FROM WinterCampaignPending'))[0].length,1);
  fail=false;const reopened=createStore({sequelize:f.db,clock:()=>25*HOUR});const r=await reopened.execute(input);assert.equal(r.state.fireFlowerOwned,true);assert.equal(r.state.wallet.buttons,99990);assert.equal(r.offline.elapsedMs,25*HOUR);
  assert.deepEqual(await reopened.execute(input),r);assert.equal((await f.db.query('SELECT * FROM WinterCampaignPending'))[0].length,0);
});
test('new UI exposes all character paths and valid bounded controls at each shovel tier',()=>{
  const s=funded();late(s);
  for(const action of ['characters','expedition','supplies','supply-reserves','finale','train','throw','shop','status']){
    const output=screen({state:s,action},'u');assert(output.components.length<=5,action);
    const ids=output.components.flatMap(r=>r.components.map(b=>b.data.custom_id));assert.equal(ids.length,new Set(ids).size,action);
    for(const r of output.components)assert(r.components.length<=5);for(const e of output.embeds)e.toJSON();
    if(action==='characters')for(const p of C.config.characters)assert(JSON.stringify(output.embeds).includes(p.name));
  }
});
test('owned portraits render on status/fight without changing combat state or duplicating controls',()=>{
  const s=funded();late(s);s.campaign.characters.req={gameAt:0};M.action(s,'character-equip','req');
  const before=structuredClone(s);
  for(const action of ['status','throw','shop','characters']){
    const output=screen({state:s,action},'u');for(const e of output.embeds)e.toJSON();
    const ids=output.components.flatMap(r=>r.components.map(b=>b.data.custom_id));assert.equal(ids.length,new Set(ids).size,action);
    if(['status','throw'].includes(action)){assert.match(output.embeds[0].data.author.name,/Requia/);assert(output.files.some(f=>f.name==='player-WINTER_REQUIA_BADGE.png'));}
  }
  assert.deepEqual(s,before);
});
test('known preceding save upgrades preserve resources; unknown identities fail closed',()=>{
  const s=funded();s.fingerprint='6447fcc38e437795f013fb6b3c15eb4606fa6bac5374046f066c086a5e939bf9';delete s.campaign;
  const wallet=structuredClone(s.wallet);M.settle(s,0);assert.equal(s.fingerprint,M.fingerprint);for(const k of Object.keys(wallet))assert.equal(s.wallet[k],wallet[k]);
  s.fingerprint='unknown';assert.throws(()=>M.settle(s,1),/incompatible/);
});
test('bounded catch-up and continuous simulation produce the same complete combat and resource state',()=>{
  const a=funded();golden(a);M.action(a,'supply-type','yellow');M.action(a,'supply-plan','balanced');M.action(a,'throw');
  const b=structuredClone(a), end=48*HOUR;M.settle(a,end);
  do{M.settle(b,end,{maxEvents:128,maxCpuMs:1});}while(b.now<end);
  assert.deepEqual(b,a);
});
test('trial defeat pauses for Retry; retries and return preserve the global attack cadence',()=>{
  const s=funded();s.strength=50;s.lift50Completed=true;M.action(s,'throw');
  const normal=structuredClone({hp:s.playerHp,enemy:s.enemyHp,penalty:s.penalized});M.action(s,'trial-start','hen');
  s.playerHp=.1;s.rng=1;M.settle(s,600000);assert.equal(s.trial.status,'defeated');assert.equal(s.active,false);
  const spent=s.ledger.spent.red||0;M.settle(s,s.now+HOUR);assert.equal(s.ledger.spent.red||0,spent);
  M.action(s,'trial-retry');assert.equal(s.penalized,false);assert.equal(s.playerHp,M.maxHp(s));assert(s.nextPlayerAt>=s.now+3000);
  const output=screen({state:s,action:'trial'},'u');const cancel=output.components.flatMap(r=>r.components).find(b=>b.data.custom_id.includes(':trial-leave:'));
  assert.equal(cancel.data.label,'Cancel');assert.equal(cancel.data.style,4);
  M.action(s,'trial-leave');assert.equal(s.playerHp,normal.hp);assert.equal(s.enemyHp,normal.enemy);assert.equal(s.penalized,normal.penalty);assert(s.nextPlayerAt>s.now);
  assert.equal(require('../services/winter/game/screens').viewFor('trial-leave'),'throw');
  assert.match(screen({state:s,action:'trial-leave'},'u').embeds[0].data.title,/Snowman/);
});
test('end-of-season settlement clamps income and leaves completed claims available',async t=>{
  const f=await storeFixture(t), end=Date.parse(require('../config/commands/event-commands.json').winter.endsAt);
  f.at(end-HOUR);const s=funded();s.campaign.trials.req={won:true,paid:true};await f.save(s);
  const expected=structuredClone(s);M.settle(expected,HOUR);
  f.at(end+10*HOUR);const r=await f.run();assert.equal(r.state.now,HOUR);assert.deepEqual(r.state.wallet,expected.wallet);
  const rejected=await f.run('supply-plan',{quantity:'push'});assert.equal(rejected.outcome,'rejected');assert.equal(rejected.state.campaign.supply.plan,'off');
  const claim=await f.run('character-claim',{quantity:'req'});assert.equal(claim.outcome,'ok');assert(claim.state.campaign.characters.req);
  f.at(end+100*HOUR);const later=await f.run();assert.equal(later.state.now,HOUR);assert.deepEqual(later.state.wallet,r.state.wallet);
});
test('exact legacy Winter badge mapping preserves owners without importing Snowball Fight badges',async t=>{
  const f=await storeFixture(t);await f.db.query("INSERT INTO BadgeOwnership VALUES ('g','u','winter-2026:hen','winter-2026','2026-01-01'),('g','u','snowball-fight:winter:azu','snowball-fight','2026-01-01')");
  const r=await f.run();assert(r.state.campaign.characters.hen);assert.equal(r.state.campaign.characters.azu,undefined);
});
test('Discord response timing metadata cannot replace the injected authoritative game clock',async t=>{
  const f=await storeFixture(t),s=funded();await f.save(s);
  const r=await f.run('status',{receivedAt:Date.now()});assert.equal(r.state.now,0);assert.equal(r.state.wallet.snow,s.wallet.snow);
});
test('verified training overpayment is refunded once, using a complete receipt chain',async t=>{
  const f=await storeFixture(t), s=M.fresh('chapter1');s.gymUnlocked=true;M.action(s,'train');M.change(s,'sweat',10000,'fixture');
  let id=0;
  async function legacyTrain(skill){const before=structuredClone(s),cost=s.strength+s.accuracy+s.defense+s.special+1;M.change(s,'sweat',-cost,'training');s[skill]++;
    if(s.strength===3&&s.gymLessonReserve!==undefined){s.wallet.sweat+=s.gymLessonReserve;delete s.gymLessonReserve;}
    await f.db.query("INSERT INTO WinterPlaytestInteractions (id,runId,guildId,userId,at,receivedAt,kind,action,request,outcome,beforeState,settledState,afterState,deltas,response) VALUES ($id,NULL,'g','u',0,0,'button',$action,'{}','ok',$before,$before,$after,'{}','{}')",{bind:{id:`legacy-${++id}`,action:`train-${skill}`,before:JSON.stringify(before),after:JSON.stringify(s)}});}
  while(s.strength<25)await legacyTrain('strength');await legacyTrain('accuracy');
  s.fingerprint='6447fcc38e437795f013fb6b3c15eb4606fa6bac5374046f066c086a5e939bf9';await f.save(s);
  const before=s.wallet.sweat,r=await f.run();assert.equal(r.state.wallet.sweat,before+25);assert.equal(r.state.campaign.trainingRefund.amount,25);assert.equal(r.state.strength,25);assert.equal(r.state.accuracy,1);
  const repeat=await f.run();assert.equal(repeat.state.wallet.sweat,r.state.wallet.sweat);assert.equal(repeat.state.ledger.sources['verified-training-refund:sweat:gained'],25);
});
test('file-backed catch-up resumes from a partial checkpoint after closing and reopening SQLite',async t=>{
  const fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
  const root=path.resolve('.runtime/winter-idle-implementation-2026-11-26/recovery-tests');fs.mkdirSync(root,{recursive:true});
  const file=path.join(root,`${randomUUID()}.sqlite`);
  const db=new Sequelize({dialect:'sqlite',storage:file,logging:false});let now=0;
  const original=createStore({sequelize:db,clock:()=>now});await original.initialize();
  const s=funded();M.action(s,'throw');s.profileAnchor=0;
  await db.query("INSERT INTO WinterPlaytestProfiles VALUES ('g','u',$state,0)",{bind:{state:JSON.stringify(s)}});
  const query=db.query.bind(db);let fail=true;
  db.query=(sql,...args)=>{
    if(fail&&sql.startsWith('UPDATE WinterPlaytestProfiles SET state=')&&args[0]?.bind?.anchor>=8*HOUR){fail=false;return Promise.reject(Error('interrupted checkpoint'));}
    return query(sql,...args);
  };
  now=25*HOUR;const input={id:'recover-file',guildId:'g',userId:'u',action:'buy-fire-flower'};
  await assert.rejects(original.execute(input),/interrupted checkpoint/);
  const [[row]]=await db.query('SELECT anchor FROM WinterPlaytestProfiles');assert(row.anchor>=4*HOUR&&row.anchor<8*HOUR);
  await db.close();
  const reopened=new Sequelize({dialect:'sqlite',storage:file,logging:false});t.after(()=>reopened.close());
  const store=createStore({sequelize:reopened,clock:()=>now}),r=await store.execute(input),expected=structuredClone(s);
  M.settle(expected,now);M.action(expected,'buy-fire-flower');
  for(const key of ['wallet','ledger','tiers','rng','buttonRng','nextPlayerAt','nextEnemyAt','playerHp','enemyHp'])assert.deepEqual(r.state[key],expected[key],key);
  assert.deepEqual(await store.execute(input),r);assert.equal((await reopened.query('SELECT * FROM WinterCampaignPending'))[0].length,0);
});
test('a reset retains permanent story and collection recognition without marking the new run complete',async t=>{
  const f=await storeFixture(t),s=funded();C.award(s,'story');
  for(const p of C.config.characters)s.campaign.characters[p.id]={gameAt:0};
  await f.save(s);await f.run();await f.run('restart',{admin:true});
  const [[row]]=await f.db.query('SELECT state FROM WinterPlaytestProfiles');const token=JSON.parse(row.state).restartToken;
  const r=await f.run('restart-confirm',{admin:true,quantity:token});
  assert(r.state.campaign.lifetimeAwards.story);assert(r.state.campaign.lifetimeAwards['full-roster']);assert.equal(r.state.campaign.awards.story,undefined);
  assert.equal(Object.keys(r.state.campaign.characters).length,4);assert.equal(r.state.wallet.sweat,0);
});

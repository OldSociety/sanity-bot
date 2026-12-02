// Summarize frozen idle studies and local checks; never opens a player database.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const root=path.resolve(process.argv[2]||'.runtime/winter-idle-implementation-2026-11-26');
const rows=fs.readFileSync(path.join(root,'full-study/results.jsonl'),'utf8').trim().split('\n').map(s=>JSON.parse(s));
const summary=JSON.parse(fs.readFileSync(path.join(root,'full-study/summary.json')));
const manual=JSON.parse(fs.readFileSync(path.join(root,'manual-study/summary.json')));
const replay=JSON.parse(fs.readFileSync(path.join(root,'final-source-replay-3.json')));
const benchmark=JSON.parse(fs.readFileSync(path.join(root,'return-benchmark.json')));
assert.equal(rows.length,1150);assert.equal(summary.histories,1150);
assert.equal(new Set(rows.map(r=>JSON.stringify(r.job)+':'+r.seed)).size,1150);
for(const r of rows){
  for(const [resource,n]of Object.entries(r.wallet)){assert(Number.isSafeInteger(n)&&n>=0);assert.equal(n,(r.ledger.gained[resource]||0)-(r.ledger.spent[resource]||0),resource);}
  assert.equal(r.ledger.sources['training:sweat:spent']||0,Object.values(r.stats).reduce((n,l)=>n+l*(l+1)/2,0)-1);
  assert(!Object.keys(r.ledger.sources).some(k=>k.includes('admin-grant')||k.includes('fixture')));
}
const relevant=(visits,collection=false)=>rows.filter(r=>r.job.visits===visits&&r.job.training==='balanced'&&r.job.supply==='balanced'&&r.job.collection===collection&&!r.job.late);
const done=(items,day,four=false)=>items.filter(r=>r.story!==null&&r.story<=day*86400000&&(!four||Object.keys(r.characters).length===4)).length;
assert(done(relevant(8),30)>=45);assert(done(relevant(12),31)>=38);assert(done(relevant(8,true),30,true)>=45);assert(done(relevant(12,true),31,true)>=38);
for(const [file,hash]of Object.entries(replay.currentHashes))assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash,`Verified source changed: ${file}`);
const log=fs.readFileSync(path.join(root,'complete-suite-final.log'),'utf8');
const pass=Number(log.match(/^# pass (\d+)$/m)?.[1]),fail=Number(log.match(/^# fail (\d+)$/m)?.[1]);assert(pass>0&&fail===0,'Final complete suite has not finished successfully.');
const median=values=>{const v=values.filter(n=>n!==undefined&&n!==null).sort((a,b)=>a-b);return v.length?(v[Math.floor((v.length-1)/2)]/86400000).toFixed(2):'incomplete';};
const folder=path.resolve('artifacts/winter-idle-2026-11-26');fs.mkdirSync(folder,{recursive:true});
const proof={histories:1150,manualHistories:manual.histories,resourceLedgers:1150,trainingCostLedgers:1150,grantedHistories:0,
  completeSuite:{pass,fail},sourceReplay:{pairs:replay.pairs,exact:replay.exact,otherDifferences:'Only two Golden award timestamps corrected to acquisition time; combat, resources and RNG unchanged'},
  collectionThreePerDay:{completeBy30:done(relevant(8,true),30,true),n:50},collectionTwoPerDay:{completeBy31:done(relevant(12,true),31,true),n:50},benchmark};
fs.writeFileSync(path.join(folder,'verification.json'),JSON.stringify(proof,null,2));
for(const [from,to]of [['full-study/summary.json','study-summary.json'],['manual-study/summary.json','manual-summary.json'],['final-source-replay-3.json','source-replay.json'],['full-study/manifest.json','study-manifest.json']])fs.copyFileSync(path.join(root,from),path.join(folder,to));
const M=require('../../services/winter/game/game');
const sourcePaths=[...new Set([...Object.keys(replay.currentHashes),'app.js','services/winter/runtime.js','services/winter/snowball-fight/runtime.js','services/winter/game/saved-progress.js','services/winter/game/campaign-persistence.js','services/winter/game/catch-up.js','services/winter/game/campaign-screen.js','services/winter/game/screens.js','services/winter/game/screen-style.js','services/winter/game/interactions.js','services/winter/game/recaps.js','services/badges.js','commands/Winter/Snow.js','config/winter/snowball-fight.json','scripts/winter/playtest-rollout.js','scripts/winter-development-register.js',...fs.readdirSync('assets/badges/Winter').map(name=>'assets/badges/Winter/'+name),'assets/characters/Winter/NNORAHC_PLACEHOLDER.jpeg'])];
const hashes=Object.fromEntries(sourcePaths.map(file=>[file,createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
fs.writeFileSync(path.join(folder,'source-manifest.json'),JSON.stringify({fingerprint:M.fingerprint,files:hashes},null,2));
const characters=M.campaign.config.characters.map(p=>`| ${p.name} | ${median(relevant(8,true).map(r=>r.characters[p.id]))} | ${relevant(8,true).filter(r=>r.characters[p.id]!==undefined).length}/50 |`).join('\n');
const policyRows=summary.summary.filter(x=>x.policy.training==='balanced'&&x.policy.supply==='balanced'&&!x.policy.late&&x.policy.visits!=='awake').map(x=>`| ${x.policy.visits===4?'6':24/x.policy.visits}/day${x.policy.collection?' + all four characters':''} | ${x.story.median?.toFixed(2)||'incomplete'} | ${x.story.completed}/${x.n} | ${x.allFour}/${x.n}${x.policy.collection?'':' (not attempted)'} |`).join('\n');
const text=`# Winter idle implementation and validation

Implemented November 26, 2026, in development source. Snowball Fight is paused without deleting its saves. The idle game now has a connected tutorial-to-S10 route, all four permanent character paths, late equipment and ammunition, optional supply automation, and story/collection endings. No bot process was restarted, no Discord registry or message was changed, and no live player database was opened or migrated for this work. Production continues to select its existing legacy runtime.

## Implemented gameplay

The ordinary route is Stone → Iron → S3/Buttons → Fire/S4 → Golden/Yellow → S5 → Diamond → S6/S7 → Necro → S8/S9 → expedition seal → S10. Existing S1–S4 prices, stats, three-second player cadence, ten-second enemy cadence, defeat accuracy and persistent victory growth remain. New values match [the reviewed plan](winter-idle-completion-plan-2026-11-13.md) and are editable in [campaign.json](../config/winter/game/campaign.json).

Diamond costs250m snow,10,000 Buttons and100 S5 wins; Necro costs1.5b snow,10,000 Buttons and100 S7 wins. Production becomes7,776/46,656 snow per second. Coats raise maximum HP to400/800 prospectively. Yellow/Diamond/Necro do100/180/300 base damage, before1% per SPC level. Secondary resources have durable production remainders and no offline cap. New Expedition trades use ordinary snow directly; legacy Shop equipment and Ice still use diamonds.

Training costs the selected stat's destination level. Endurance opens at STR25; SPC requires STR25/ACC25/DEF25. Levels and existing balances are retained. A one-time refund requires a complete matching receipt chain from the current profile incarnation; missing or inconsistent history does not create guessed currency.

Supplies offers10-minute/1-hour/4-hour purchases and explicit Off/Save/Balanced/Push budgets. Enabled plans use25/50/75% of newly gathered snow, start with zero credit, respect a selected wallet reserve and buy100-attack batches. Distinct Spicy and Fire choices remain available. The early fight/status guidance points to Supplies, and late screens show the actual selected ammunition and its hit/miss feedback.

## Four permanent character paths

Hendrix's trial opens at STR50/50 lb; permanent claim needs the recorded win, STR100 and the100-lb lift after75 lb. Azulis requires Golden, Soup Kitchen support,100 S4 wins and her trial victory. Requia requires Diamond,100 S6 wins and his trial victory. Kylax requires Necro,100 S8 wins and his trial victory. NPC services are available before character ownership. Each first trial victory grants100 Sweat once per season; a free claim grants a permanent badge and cosmetic portrait. Selection changes no combat stats or Arena entitlements.

Trials preserve and pause the normal opponent's HP, accuracy penalty and remaining timers. Gathering continues; snowman victories and Buttons pause. Defeat stops for Retry, victory stops for claim/return, and red Cancel returns to the normal fight without healing or an attack burst. Character ownership and trial reward receipts survive diagnostic resets. N'norah'c retains the separate seven-clue recipe and existing temporary portrait.

| Character | Median ownership day with three visits/day | Owned by day31 |
|---|---:|---:|
${characters}

These are outcomes of the declared collection policy, including pauses until its next visit, not minimum acquisition times.

## Balance results

The main study completed **1,150 source-engine histories**:600 visit/training histories,100 collection histories,300 supply comparisons and150 late-entry histories,50 fixed seeds per cohort. It used real tutorial purchases, finite supplies, actual combat and exact resource ledgers, without grants, fabricated wins, gambling, fishing or secret bonuses. Each frozen model and policy remains under [the evidence directory](../.runtime/winter-idle-implementation-2026-11-26/full-study/); [summary](../artifacts/winter-idle-2026-11-26/study-summary.json).

| Balanced-supply policy | Median main completion day among finishers | Main clear by31 | Characters owned by31 |
|---|---:|---:|---:|
${policyRows.replace('0.5/day','Every48h')}

The principal collection targets passed: **${done(relevant(8,true),30,true)}/50** three-visit histories finished S10 with all four by day30, and **${done(relevant(12,true),31,true)}/50** two-visit histories did so by day31. All50 in each collection cohort owned all four by31. Nine two-visit histories missed the main ending; they remain recorded as incomplete. Percentile completion times describe finishers and must be read alongside these completion rates.

Buying only200 attacks per visit with automatic supply Off failed the main ending in both50-seed comparisons. A separate20-history check using the largest affordable manual duration purchase completed20/20 main stories; [manual results](../artifacts/winter-idle-2026-11-26/manual-summary.json). Automatic supply is useful, not a mandatory entitlement. Spending75% on supplies delayed Diamond compared with Balanced. Every48-hour visits and late entry did not meet the31-day finale under their tested policies; no catch-up rewards or extra event days were invented to conceal that result. The configured Nov26–Jan3 availability window is unchanged;31 days is the design study horizon, not a silently changed production schedule.

## Integrity and performance

- **${pass} checks passed** in the complete Winter/Snowball Fight suite. Additional targeted checks cover file-backed interruption/reopening, exact per-stat refunds, season-end clamping, separate legacy badge mapping, portraits, control capacity and cancellation styling. Logs are retained in [the work directory](../.runtime/winter-idle-implementation-2026-11-26/).
- All1,150 final resource and training-cost ledgers reconcile; no study history contains fixture/admin grants. Source snapshots and1150 distinct policy/seed identities were verified.
-23 sampled paired histories were replayed from frozen study and final engines:21 final states matched exactly; two differed only because the Golden award timestamp now uses the original trade time rather than a later settlement boundary. Combat, currencies and RNG matched in all23 pairs. [Replay details](../artifacts/winter-idle-2026-11-26/source-replay.json).
- A31-day active return took **${(benchmark.longReturnMs/1000).toFixed(2)} seconds** and committed${benchmark.durableSegments} progress segments in isolated SQLite. Ordinary request p95 was${benchmark.ordinaryP95Ms.toFixed(1)}ms. These measure local engine/database work, not Discord network latency. Its final combat/resources/RNG matched continuous simulation.
- Catch-up yields after bounded event/25ms work budgets and commits progress before applying the captured request once. A persisted pending request resumes on the owner's next interaction; no recurring abandoned-player sweep was added. End-of-season gains stop at the configured end timestamp.

## Data and activation

Authorized startup will add WinterCampaignAwards and WinterCampaignPending and reuse the existing scoped character/badge tables. Permanent rewards, ownership, state and interaction receipts commit transactionally. The immediately preceding idle fingerprint is recognized; unknown saves fail closed, completed historical runs remain frozen, and separate Snowball Fight/legacy data is preserved. Five new vector/PNG milestone badges were added; existing character art and Arena mechanics were not edited.

Development command definitions add Characters, Expedition, Supplies and Finale. Production command definitions retain their prior subcommands and event checks. The configured bot-tests channel remains eligible, with owner/role/environment checks intact. No dependency, commit, push, worktree or production reload action was performed.

The implementation is ready for a controlled development activation and real Discord acceptance. Before activation, take stopped-writer source/database backups, verify the candidate source manifest, perform scoped development registration and inspect startup/schema/row preservation. Production promotion and reload require separate human authorization. No live Discord rendering or human playtest is claimed by the offline checks.
`;
const formatted=text.replace(/([a-z])(\d)/g,'$1 $2').replace(/\bp 95\b/g,'p95').replace(/([A-Za-z]),(?=[A-Za-z0-9])/g,'$1, ').replace(/^-([0-9])/gm,'- $1');
fs.writeFileSync('docs/winter-idle-implementation-2026-11-26.md',formatted);
console.log(JSON.stringify(proof,null,2));

// Isolated SQLite performance/integrity check, not a progression forecast.
const {Sequelize}=require('sequelize'),{performance}=require('node:perf_hooks'),assert=require('node:assert/strict'),fs=require('node:fs');
const M=require('../../services/winter/game/game'),{createStore}=require('../../services/winter/game/saved-progress');
async function main(){
  const db=new Sequelize({dialect:'sqlite',storage:':memory:',logging:false});let now=0;
  try{
    const store=createStore({sequelize:db,clock:()=>now,seed:()=>314159});await store.initialize();
    const s=M.fresh('s3',314159);s.liveRules=true;s.profileAnchor=0;M.change(s,'snow',1000000,'performance-fixture');M.action(s,'throw');
    await db.query("INSERT INTO WinterPlaytestProfiles VALUES ('g','u',$state,0)",{bind:{state:JSON.stringify(s)}});
    const times=[];
    for(let i=0;i<25;i++){const start=performance.now();await store.execute({guildId:'g',userId:'u',id:`warm-${i}`,action:'status'});times.push(performance.now()-start);}
    now=31*86400000;const start=performance.now();const result=await store.execute({guildId:'g',userId:'u',id:'long-return',action:'status'});const longReturnMs=performance.now()-start;
    const expected=structuredClone(s);M.settle(expected,now);
    for(const key of ['wallet','ledger','tiers','rng','buttonRng','nextPlayerAt','nextEnemyAt','playerHp','enemyHp','brown'])assert.deepEqual(result.state[key],expected[key],key);
    assert.equal(result.state.now,now);const [[count]]=await db.query("SELECT COUNT(*) n FROM WinterPlaytestCheckpoints WHERE cause='catch-up'");
    const report={environment:'isolated in-memory SQLite; mocked game clock; no Discord latency measurement',ordinaryP95Ms:times.sort((a,b)=>a-b)[23],longReturnMs,daysRecovered:31,durableSegments:count.n,exactCombatResourceRngMatch:true};
    if(process.argv[2])fs.writeFileSync(process.argv[2],JSON.stringify(report,null,2));console.log(JSON.stringify(report));
  }finally{await db.close();}
}
main().catch(error=>{console.error(error);process.exitCode=1;});

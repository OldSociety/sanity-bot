// Offline source-engine study. No Discord, production modules or live database.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { performance } = require('node:perf_hooks');
const DAY = 86400000, HOUR = 3600000;
if (!isMainThread) {
  const M = require(path.join(workerData.model, 'services/winter/game/game'));
  const { policy } = require(workerData.policyFile || './campaign-policy');
  const results = [];
  for (let n=0;n<workerData.seeds;n++) {
    const seed=271828+n*7919, p=policy(M,workerData.job), s=p.tutorial(seed), end=(31-(workerData.job.late||0))*DAY;
    const start=performance.now();
    p.visit(s);
    const step=workerData.job.visits==='awake' ? 300000 : workerData.job.visits*HOUR;
    for(let at=step;at<=end;at+=step){
      if(at<=s.now)continue;
      if(workerData.job.visits==='awake' && at%DAY>=16*HOUR && at%DAY!==0)continue;
      M.settle(s,at);p.visit(s);
      if(s.campaign.awards.story&&(!workerData.job.collection||Object.keys(s.campaign.characters).length===4))break;
    }
    if(s.now<end && !s.campaign.awards.story)M.settle(s,end);
    M.validate(s);
    const ownership=Object.fromEntries(Object.entries(s.campaign.characters).map(([k,v])=>[k,v.gameAt]));
    results.push({seed,job:workerData.job,gameAt:s.now,story:s.milestones.story??null,characters:ownership,
      milestones:s.milestones,shovel:s.tier,target:s.target,stats:{str:s.strength,acc:s.accuracy,def:s.defense,spc:s.special},
      wallet:s.wallet,ledger:s.ledger,tiers:s.tiers,trial:s.trial?.status??null,cpuMs:performance.now()-start,
      stateHash:createHash('sha256').update(JSON.stringify(s)).digest('hex')});
  }
  parentPort.postMessage(results);
} else {
  const destination=process.argv[2]||'.runtime/winter-idle-implementation-2026-11-26/study-1';
  const count=Number(process.argv[3]||50), model=path.resolve(destination,'model');
  const manifestFile=path.join(destination,'manifest.json'), resume=process.argv.includes('--resume');
  if(fs.existsSync(manifestFile)&&!resume)throw Error('Choose a new study directory or explicitly resume its unchanged frozen model.');
  const {sourceFiles}=require('../../services/winter/studies/source-files');
  const files=sourceFiles(['services/winter/game/game.js']);
  fs.mkdirSync(model,{recursive:true});
  const hashes={};
  if(!resume){
    for(const file of files){const to=path.join(model,file);fs.mkdirSync(path.dirname(to),{recursive:true});const bytes=fs.readFileSync(file);fs.writeFileSync(to,bytes);hashes[file]=createHash('sha256').update(bytes).digest('hex');}
    const policyBytes=fs.readFileSync(__dirname+'/campaign-policy.js');fs.writeFileSync(path.join(destination,'campaign-policy.js'),policyBytes);
    fs.writeFileSync(manifestFile,JSON.stringify({createdAt:new Date().toISOString(),seeds:count,hashes,policyHash:createHash('sha256').update(policyBytes).digest('hex')},null,2));
  }else{
    const manifest=JSON.parse(fs.readFileSync(manifestFile));if(manifest.seeds!==count)throw Error('Seed count differs from the original study.');
    for(const [file,hash]of Object.entries(manifest.hashes))if(createHash('sha256').update(fs.readFileSync(path.join(model,file))).digest('hex')!==hash)throw Error(`Frozen source changed: ${file}`);
    if(createHash('sha256').update(fs.readFileSync(path.join(destination,'campaign-policy.js'))).digest('hex')!==manifest.policyHash)throw Error('Frozen policy changed.');
  }
  const jobs=[];
  for(const visits of [4,8,12,24,48,'awake'])for(const training of ['balanced','strength'])jobs.push({visits,training,supply:'balanced',collection:false});
  for(const visits of [8,12])jobs.push({visits,training:'balanced',supply:'balanced',collection:true});
  for(const visits of [8,12])for(const supply of ['off','save','push'])jobs.push({visits,training:'balanced',supply,collection:false});
  for(const late of [7,14,21])jobs.push({visits:8,training:'balanced',supply:'balanced',collection:true,late});
  const jobsAt=process.argv.indexOf('--jobs');
  if(jobsAt>=0)jobs.splice(0,jobs.length,...JSON.parse(fs.readFileSync(process.argv[jobsAt+1],'utf8')));
  const resultFile=path.join(destination,'results.jsonl');
  const results=resume&&fs.existsSync(resultFile)?fs.readFileSync(resultFile,'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)):[];
  const completeJobs=new Set(jobs.filter(job=>results.filter(r=>JSON.stringify(r.job)===JSON.stringify(job)).length===count).map(job=>JSON.stringify(job)));
  const pendingJobs=jobs.filter(job=>!completeJobs.has(JSON.stringify(job))),started=performance.now();let completed=completeJobs.size,next=0;
  const concurrency=Math.min(4,require('node:os').availableParallelism());
  console.log(`Resuming ${results.length} retained histories; ${pendingJobs.length} cohorts remain, ${concurrency} workers.`);
  async function worker(){
    while(next<pendingJobs.length){const job=pendingJobs[next++];const rows=await new Promise((resolve,reject)=>{const w=new Worker(__filename,{workerData:{model,seeds:count,job,policyFile:path.resolve(destination,'campaign-policy.js')}});w.once('message',resolve);w.once('error',reject);w.once('exit',code=>{if(code)reject(Error(`Worker exit ${code}`));});});
      results.push(...rows);completed++;fs.appendFileSync(path.join(destination,'results.jsonl'),rows.map(r=>JSON.stringify(r)).join('\n')+'\n');
      const summary=summarize(rows);console.log(JSON.stringify({completed,total:jobs.length,...summary}));
    }
  }
  const quantile=(values,p)=>{const v=values.filter(x=>x!==null&&x!==undefined).sort((a,b)=>a-b);return v.length?v[Math.min(v.length-1,Math.floor((v.length-1)*p))]/DAY:null;};
  function summarize(rows){const metric=key=>({completed:rows.filter(r=>r.milestones[key]!==undefined).length,p10:quantile(rows.map(r=>r.milestones[key]),.1),median:quantile(rows.map(r=>r.milestones[key]),.5),p90:quantile(rows.map(r=>r.milestones[key]),.9)});
    return {policy:rows[0].job,n:rows.length,story:metric('story'),golden:metric('goldenShovel'),diamond:metric('diamondShovel'),necro:metric('necroShovel'),allFour:rows.filter(r=>Object.keys(r.characters).length===4).length,storyAndFour:rows.filter(r=>r.story!==null&&Object.keys(r.characters).length===4).length,medianCpuMs:rows.map(r=>r.cpuMs).sort((a,b)=>a-b)[Math.floor(rows.length/2)]};}
  Promise.all(Array.from({length:concurrency},worker)).then(()=>{
    const summary=jobs.map(job=>summarize(results.filter(r=>JSON.stringify(r.job)===JSON.stringify(job))));
    fs.writeFileSync(path.join(destination,'summary.json'),JSON.stringify({histories:results.length,elapsedMs:performance.now()-started,summary},null,2));
    console.log(`Completed ${results.length} exact source-engine histories.`);
  }).catch(error=>{console.error(error);process.exitCode=1;});
}

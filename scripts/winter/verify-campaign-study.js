// Replay sampled frozen histories against the final workspace engine. No live DB.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {createHash}=require('node:crypto');
const {Worker,isMainThread,parentPort,workerData}=require('node:worker_threads');
const DAY=86400000,HOUR=3600000;
function play(M,makePolicy,row){
  const p=makePolicy(M,row.job),s=p.tutorial(row.seed),end=(31-(row.job.late||0))*DAY;p.visit(s);
  const step=row.job.visits==='awake'?300000:row.job.visits*HOUR;
  for(let at=step;at<=end;at+=step){if(at<=s.now)continue;if(row.job.visits==='awake'&&at%DAY>=16*HOUR&&at%DAY!==0)continue;M.settle(s,at);p.visit(s);if(s.campaign.awards.story&&(!row.job.collection||Object.keys(s.campaign.characters).length===4))break;}
  if(s.now<end&&!s.campaign.awards.story)M.settle(s,end);M.validate(s);return s;
}
if(!isMainThread){
  const source=require(path.join(workerData.root,'model/services/winter/game/game'));
  const current=require(path.join(workerData.current,'services/winter/game/game'));
  const {policy}=require(path.join(workerData.root,'campaign-policy.js'));
  const original=play(source,policy,workerData.row),final=play(current,policy,workerData.row);
  assert.equal(createHash('sha256').update(JSON.stringify(original)).digest('hex'),workerData.row.stateHash,'Frozen replay differs from recorded history');
  const differences=[];
  function diff(a,b,p=''){
    if(Object.is(a,b))return;
    if(a&&b&&typeof a==='object'&&typeof b==='object'){for(const k of new Set([...Object.keys(a),...Object.keys(b)]))diff(a[k],b[k],p?`${p}.${k}`:k);}
    else differences.push(p);
  }
  diff(original,final);
  assert(differences.every(p=>['campaign.awards.golden.gameAt','milestones.golden'].includes(p)),`Unexplained final-state differences: ${differences.join(', ')}`);
  parentPort.postMessage({job:workerData.row.job,seed:workerData.row.seed,exact:differences.length===0,differences});
}else{
  const root=path.resolve(process.argv[2]), output=process.argv[3]||path.join(root,'final-source-replay.json');
  const current=path.resolve(path.dirname(output),path.basename(output,'.json')+'-model');
  if(fs.existsSync(current))throw Error('Choose a fresh verification output; earlier snapshots are retained.');
  const currentHashes={};
  for(const file of require('../../services/winter/studies/source-files').sourceFiles(['services/winter/game/game.js'])){
    const target=path.join(current,file),bytes=fs.readFileSync(file);fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,bytes);currentHashes[file]=createHash('sha256').update(bytes).digest('hex');
  }
  const rows=fs.readFileSync(path.join(root,'results.jsonl'),'utf8').trim().split('\n').map(x=>JSON.parse(x));
  const selected=[...new Set(rows.map(r=>JSON.stringify(r.job)))].map(job=>rows.find(r=>JSON.stringify(r.job)===job));
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json')));
  for(const [file,hash]of Object.entries(manifest.hashes))assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root,'model',file))).digest('hex'),hash,file);
  const results=[];let next=0;
  async function work(){while(next<selected.length){const row=selected[next++];const result=await new Promise((resolve,reject)=>{const w=new Worker(__filename,{workerData:{root,current,row}});w.once('message',resolve);w.once('error',reject);w.once('exit',code=>{if(code)reject(Error(`Worker exit ${code}`));});});results.push(result);console.log(`Verified ${results.length}/${selected.length} paired histories.`);}}
  Promise.all(Array.from({length:4},work)).then(()=>{
    for(const [file,hash]of Object.entries(currentHashes))assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash,`Workspace engine changed during verification: ${file}`);
    fs.writeFileSync(output,JSON.stringify({pairs:results.length,exact:results.filter(r=>r.exact).length,allowedCorrection:'Golden award time follows its purchase timestamp, independently of settlement chunk size',currentHashes,currentSnapshot:current,results},null,2));
  }).catch(e=>{console.error(e);process.exitCode=1;});
}

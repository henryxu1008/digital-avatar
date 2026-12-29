// Deliberately outside the regular test glob. Requires approved local
// Prometheus and Alertmanager binaries, never an existing service address.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {copyFile,mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {isAbsolute,join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as pause} from 'node:timers/promises';
import {stringify} from 'yaml';
import getPort from 'get-port';
import {exposition,checks} from '../deploy/pilot-watch.mjs';
import {pilotReleaseTag} from '../server/deployment-config.mjs';
import {alertReceipts,verifyAlertDrill,observerStaleSeconds} from '../deploy/pilot-alert-drill.mjs';

const [prometheus,alertmanager]=process.argv.slice(2);
assert.ok(process.argv.length===4&&isAbsolute(prometheus)&&isAbsolute(alertmanager));
const host='127.0.0.1',receiver='loopback',instance='simulation';
const site={schoolId:'synthetic',environment:'simulation',binding:'0'.repeat(64),
 target:'isolated',configVersion:'loopback-1',release:'a'.repeat(40)};
const alerts={source:'TEST-source',database:'TEST-database',observer:'TEST-observer',recovery:'TEST-recovery'};
const cases={},children=[],receipts=[];
// A shortened but real simulated directory lifetime. Keep the deployed
// observer stale rule and wait for both timeouts on the actual clock.
const maxDirectoryAgeSeconds=122,maxNotificationSeconds=50;
const waits={source:maxDirectoryAgeSeconds,observer:observerStaleSeconds,database:0};
const now=()=>new Date().toISOString();
const directory=await mkdtemp(join(tmpdir(),'pilot-alert-'));
let failure,fault=null,healthy=false,lastSampleAt;

function run(program,args){
 const env=Object.fromEntries(['SystemRoot','WINDIR','TEMP','TMP','TMPDIR'].filter(k=>process.env[k]).map(k=>[k,process.env[k]]));
 const child=spawn(program,args,{cwd:directory,windowsHide:true,env,stdio:['ignore','ignore','pipe']});
 children.push(child);
 let tail='';
 child.stderr.on('data',chunk=>tail=(tail+chunk).slice(-1200));
 child.on('error',error=>{failure=error});
 child.on('exit',code=>{failure=Error('Drill child exited '+code+' '+tail)});
}

async function waitFor(label,read,waitSeconds=0){
 const stop=Date.now()+(waitSeconds+maxNotificationSeconds)*1000;
 while(!failure&&Date.now()<stop){
  const result=read();
  if(result)return result;
  await pause(100);
 }
 throw failure??Error('Timed out waiting for '+label);
}

const server=createServer(async(req,res)=>{
 try{
  if(req.method==='GET'&&req.url==='/metrics'){
   const missing=fault==='source'&&Date.now()<Date.parse(lastSampleAt)+1000*maxDirectoryAgeSeconds?null:fault;
   const status=Object.fromEntries(checks.map(key=>[key,key!==missing]));
   const checkedAt=fault==='observer'?lastSampleAt:now();
   res.setHeader('content-type','text/plain; version=0.0.4');
   res.end(exposition({status,checkedAt,metrics:{}}));
   healthy=true;
  }else if(req.method==='POST'&&req.url==='/alerts'){
   const chunks=[];
   let bytes=0;
   for await(const chunk of req){
    bytes+=chunk.length;
    assert.ok(bytes<=65536);
    chunks.push(chunk);
   }
   const body=Buffer.concat(chunks);
   for(const event of alertReceipts(body,now())){
    // A group-wide alert with no instance on initial startup cannot
    // count as an individual school receipt.
    if(event.releaseTag===pilotReleaseTag(site))receipts.push(event);
   }
   res.writeHead(200).end();
  }else res.writeHead(404).end();
 }catch(error){failure=error;res.writeHead(400).end()}
});

try{
 server.listen(0,host);
 await once(server,'listening');
 const endpoint=host+':'+server.address().port;
 const am=host+':'+await getPort({host}),prom=host+':'+await getPort({host});
 assert.notEqual(am,prom);
 await copyFile(new URL('../deploy/pilot-alerts.yml',import.meta.url),join(directory,'rules.yml'));
 await writeFile(join(directory,'am.yml'),stringify({
  route:{receiver:'discard',group_by:['alertname','instance','check'],group_wait:'1s',group_interval:'1s',repeat_interval:'5m',
   routes:[{receiver,matchers:['instance="simulation"']}]},
  receivers:[{name:'discard'},{name:receiver,webhook_configs:[{url:'http://'+endpoint+'/alerts',send_resolved:true}]}]
 }));
 await writeFile(join(directory,'prom.yml'),stringify({
  global:{scrape_interval:'1s',scrape_timeout:'1s',evaluation_interval:'1s'},
  rule_files:['rules.yml'],
  alerting:{alertmanagers:[{static_configs:[{targets:[am]}]}]},
  scrape_configs:[{job_name:'school-pilot',static_configs:[{targets:[endpoint],labels:{
   instance,school_id:site.schoolId,pilot_release:pilotReleaseTag(site)
  }}]}]
 }));
 run(alertmanager,['--config.file=am.yml','--storage.path=am','--web.listen-address='+am,'--cluster.listen-address=']);
 run(prometheus,['--config.file=prom.yml','--storage.tsdb.path=prom','--web.listen-address='+prom]);
 await waitFor('first scrape',()=>healthy);
 for(const key of ['source','database','observer']){
  const faultAt=now();
  lastSampleAt=key==='observer'?new Date(Math.floor(Date.parse(faultAt)/1000)*1000).toISOString():faultAt;
  fault=key;
  const receive=status=>waitFor(key+' '+status,()=>receipts.find(e=>
   (e.check??'observer')===key&&e.status===status),status==='firing'?waits[key]:0);
  const firing=await receive('firing');
  // Keep the fault active until recovery can be observed strictly after
  // receipt, even when both callbacks run in the same clock tick.
  await waitFor(key+' recovery clock',()=>Date.now()>Date.parse(firing.receivedAt));
  const restoredAt=now();
  fault=null;
  const resolved=await receive('resolved');
  cases[key]={faultAt,...(waits[key]?{lastSampleAt}:{}),firing,restoredAt,resolved};
  console.error(JSON.stringify({key,faultAt,lastSampleAt:cases[key].lastSampleAt,startsAt:firing.startsAt,
   firingReceivedAt:firing.receivedAt,restoredAt,endsAt:resolved.endsAt,resolvedReceivedAt:resolved.receivedAt}));
 }
 const report={...site,checkedAt:now(),alerts,instance,receiver,maxDirectoryAgeSeconds,
  maxDeliverySeconds:Math.max(...Object.values(waits))+maxNotificationSeconds,maxNotificationSeconds,cases};
 verifyAlertDrill(report,{...site,alerts,checkedAt:now()});
 console.log(JSON.stringify(report));
}finally{
 for(const child of children.reverse()){
  if(child.pid&&child.exitCode===null&&child.signalCode===null){
   const closed=once(child,'close');
   child.kill();
   await closed;
  }
 }
 server.closeAllConnections();
 server.close();
 await rm(directory,{recursive:true,force:true,maxRetries:3});
}

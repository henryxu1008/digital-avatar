import assert from 'node:assert/strict';
import {once} from 'node:events';
import {fork} from 'node:child_process';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {teachingTestClient} from './teaching-test-client.mjs';

const modelName='gpt-5.4-mini-2026-03-17';
const answer='课堂练习已收到。';
const timeout=()=>AbortSignal.timeout(30000);
const permissions=['models:manage','credits:manage','products:manage'];
export async function until(read,check){
 const deadline=Date.now()+90000;
 do{
  const result=await read();
  if(check(result))return result;
  await wait(100);
 }while(Date.now()<deadline);
 assert.fail('Expected terminal state was not reached in 90s');
}

export async function modelServer(t){
 let active=0,peak=0,gate;
 const calls=[],streamMs=[];
 const model=createServer(async(req,res)=>{
  assert.equal(req.url,'/v1/chat/completions');
  assert.equal(req.headers.authorization,undefined);
  const chunks=[];
  for await(const chunk of req)chunks.push(chunk);
  const {messages,stream}=JSON.parse(Buffer.concat(chunks));
  assert.equal(stream,true);
  assert.match(JSON.stringify(messages),/课堂助教/);
  calls.push(req.headers['x-p6-web']);
  const began=performance.now();
  peak=Math.max(++active,peak);
  const id='p6-'+calls.length;
  const frame=data=>'data: '+JSON.stringify({id,model:modelName,service_tier:'default',...data})+'\n\n';
  const text=JSON.stringify({answer,insufficient:false,basis:'general',citations:[]});
  res.writeHead(200,{'content-type':'text/event-stream'});
  res.write(frame({choices:[{index:0,delta:{content:text.slice(0,15)},finish_reason:null}]}));
  if(gate){
   if(active>=gate.expected)gate.started.resolve();
   await gate.release.promise;
  }
  await wait(60);
  res.end(frame({choices:[{index:0,delta:{content:text.slice(15)},finish_reason:null}]})+
   frame({choices:[{index:0,delta:{},finish_reason:'stop'}]})+
   frame({choices:[],usage:{prompt_tokens:1000,prompt_tokens_details:{cached_tokens:0},
    completion_tokens:500,total_tokens:1500}})+'data: [DONE]\n\n');
  streamMs.push(performance.now()-began);
  active--;
 });
 model.listen(0,'127.0.0.1');
 await once(model,'listening');
 t.after(()=>{gate?.release.resolve();model.close();model.closeAllConnections()});
 return {
  url:'http://127.0.0.1:'+model.address().port,calls,streamMs,get peak(){return peak},
  reset(){assert.equal(active,0);peak=0},
  pause(expected=1){
   assert.equal(active,0);
   const current={expected,started:Promise.withResolvers(),release:Promise.withResolvers()};
   gate=current;
   return {started:current.started.promise,resume(){
    if(gate===current){current.release.resolve();gate=undefined}
   }};
  }
 };
}

async function startProcess(t,node,{env,model,worker=new URL('./p6-load-web.mjs',import.meta.url)},consumer){
 const child=fork(worker,[],{
  env:{},execArgv:['--experimental-strip-types'],stdio:['ignore','ignore','inherit','ipc']});
 const exit=once(child,'exit');
 const message=()=>Promise.race([once(child,'message',{signal:timeout()}).then(([value])=>value),
  exit.then(([code])=>{throw Error('Process '+node+' exited '+code)})]);
 function reply(payload){
  const ready=message();
  child.send(payload);
  return ready;
 }
 async function stopped(){
  // Bound teardown beyond the production drain deadline.
  const alarm=setTimeout(()=>child.kill(),225000);
  try{assert.deepEqual(await exit,[0,null])}finally{clearTimeout(alarm)}
 }
 async function stop(){
  if(!child.connected)return;
  child.send('stop');
  await stopped();
 }
 t.after(stop);
 const ready=await reply({env,model:model.url,node,consumer});
 assert.equal(ready.consumer,consumer);
 assert.equal(Number.isInteger(ready.port),!consumer);
 return {node,port:ready.port,exit,stop,stopped,reply,async armCrash(){
  await reply('crash');
  return {posted:message(),drop:()=>child.send('drop')};
 }};
}

export async function startWeb(t,node,options){
 const {env,courseId,otherCourseId,http}=options;
 const server=options.isolatedHosts?await (await import('./p6-isolated-host.mjs')).isolatedWeb(t,node,options):
  await startProcess(t,node,options,false);
 const {port}=server;
 const origin=env.PLATFORM_ORIGIN;
 const client=teachingTestClient({courseId,otherCourseId,origin,env,experiments:true});
 const request=client.requestFor(port,origin,env.SKILL_SESSION_ISSUER);
 async function post(sub,path,body,expected=200){
  const authorization=client.authorization(sub,sub==='A001'?{permissions}:{});
  const started=process.hrtime.bigint();
  let status;
  try{
   const response=await fetch('http://127.0.0.1:'+port+'/api/'+path,{method:'POST',redirect:'error',signal:timeout(),
    headers:{authorization,origin,'content-type':'application/json'},body:JSON.stringify(body)});
   const data=await response.json();
   status=response.status;
   assert.equal(status,expected,[node,path,body.action,String(data.error??'')].join(' '));
   return data;
  }finally{http?.recordPost(path,process.hrtime.bigint()-started,status,expected)}
 }
 return {...server,client,request,post,market:(sub,data,status)=>post(sub,'market',data,status)};
}

export function workerGroup(t,context){
 let counter=0,concurrency=0;
 const members=[];
 const start=()=>startProcess(t,'consumer-'+(++counter),{...context,env:{
  ...context.env,TEACHING_CONVERSATION_CONCURRENCY:String(concurrency)
 }},true);
 return {members,
  async scale(processes,slots){
   const previous=members.splice(slots===concurrency?processes:0);
   concurrency=slots;
   while(members.length<processes)members.push(await start());
   await Promise.all(previous.map(w=>w.stop()));
  },
  async drain(release){
   const previous=members.splice(0);
   const acknowledgements=await Promise.all(previous.map(w=>w.reply('drain')));
   for(const ack of acknowledgements)assert.deepEqual(ack,{draining:true});
   release();
   await Promise.all(previous.map(w=>w.stopped()));
  },
  async replace(index){members[index]=await start()},
  topology(){return {processes:members.length,concurrency,slots:members.length*concurrency}}
 };
}

export function command(actorId,body){
 return {...body,requestId:randomUUID(),actorId};
}

export async function publish([a,b],buyers,{configured=false,allowOpen=false}={}){
 if(!configured){
  await a.post('A001','skill-gateway',{action:'provider-save',owner:'A001',provider:'OpenAI',apiKey:'fixture-only'});
  await b.post('A001','skill-gateway',{action:'platform-model-sync',models:[{
   id:17,provider:'OpenAI',name:modelName,inputRate:'1',outputRate:'2'}]});
 }
 for(const accountId of buyers){
  await a.post('A001','account-credits',{action:'initialize',actorId:'A001',accountId,amount:500});
 }
 const avatar=await a.request('T001','/avatars',{body:{name:'教学分身',intro:'',identity:'课堂助教',
  style:'耐心解答',values:'',boundaries:'',expectedRevision:0}});
 assert.equal(avatar.status,200);
 const submit=command('T001',{action:'submit',expectedRevision:0,name:'复习指导',description:'指导课后复习',
  avatarId:avatar.data.avatarId,avatarRevision:1,mountRevision:0,modelId:17,modelRevision:1,
  inputRate:'2',outputRate:'4',allowOpen,audience:'public'});
 const {id,version}=await b.market('T001',submit);
 const ref={id,version};
 await a.market('A001',command('A001',{action:'approve',...ref,expectedRevision:1}));
 const state=await b.market(buyers[0],{action:'state'});
 assert.equal(state.items[0]?.id,id);
 return ref;
}

export async function verifyTurn([a,b],command,receipt){
 const sub=command.actorId;
 const task={action:'task',taskId:receipt.taskId};
 const accepted=performance.now();
 const done=await until(()=>b.market(sub,task),v=>!['queued','running'].includes(v.status));
 const received=performance.now();
 assert.equal(done.status,'completed');
 assert.equal(done.points,4);
 assert.equal(done.answer,answer);
 assert.ok(done.events.length>=2);
 const tail=await a.market(sub,{...task,after:done.events[0].seq});
 const resumed=performance.now();
 assert.deepEqual(tail.events,done.events.slice(1));
 assert.deepEqual(await b.market(sub,command),receipt);
 return {waitAnswerMs:received-accepted,resumeMs:resumed-received,replayMs:performance.now()-resumed};
}

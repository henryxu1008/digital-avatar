import {createHash} from 'node:crypto';

const hash=value=>createHash('sha256').update(value);
const scope=value=>hash(value).digest('hex');
function subscriptions(actor,id){
 const keys=[scope(hash(id).digest()),scope('account:'+actor.sub+'\n'+actor.iss)];
 for(const course of actor.courseIds){
  keys.push(scope('course:'+course));
  if(actor.role==='教师端')keys.push(scope('teacher:'+course));
 }
 return keys;
}

// One LISTEN connection per active web process. No transaction, locks or
// dedicated connection per browser. Notifications never authorize a read.
export function schoolChanges(timeout=15000){
 let opening,client,closed=false,idle;
 const waiting=new Set();
 function notify({channel,payload}){
  if(channel==='teaching_scope_changed')for(const entry of waiting)entry.signal(payload);
 }
 function disconnect(){
  clearTimeout(idle);
  if(client){
   const old=client;
   client=undefined;
   old.off('notification',notify).off('error',disconnect).off('end',disconnect);
   old.release(true); // do not return a listening socket to the query pool
  }
  for(const entry of waiting)entry.fail();
 }
 async function start(pool){
  if(closed||pool.options.max<2)throw Error();
  const db=await pool.connect();
  if(closed){db.release(true);throw Error()}
  client=db;
  db.on('notification',notify).on('error',disconnect).on('end',disconnect);
  try{await db.query('LISTEN teaching_scope_changed')}
  catch(error){if(client===db)disconnect();throw error}
 }
 async function wait(pool,res,id,read){
  clearTimeout(idle);
  let timer,keys,finish,failed=false;
  // Listen before the session lookup so commits during authorization
  // cannot fall between the snapshot and registration.
  const duringRead=new Set();
  const result=new Promise(resolve=>{finish=resolve});
  const cancel=()=>finish(false);
  const entry={
   signal(key){
    if(!keys)duringRead.add(key);
    else if(keys.has(key))finish(true);
   },
   fail(){failed=true;cancel()}
  };
  waiting.add(entry);
  res.once('close',cancel);
  try{
   if(!client&&!opening)opening=start(pool).finally(()=>{opening=undefined});
   if(opening)await opening;
   if(!client||failed)throw Error();
   const actor=await read();
   keys=new Set(subscriptions(actor,id));
   for(const key of duringRead)entry.signal(key);
   duringRead.clear();
   const remaining=actor.exp*1000-Date.now();
   timer=setTimeout(()=>finish(remaining<=timeout),Math.max(1,Math.min(remaining,timeout)));
   const changed=res.destroyed?false:await result;
   if(failed)throw Error();
   return changed;
  }finally{
   clearTimeout(timer);
   res.off('close',cancel);
   waiting.delete(entry);
   if(!waiting.size&&client)idle=setTimeout(disconnect,1000).unref();
  }
 }
 return {wait,close(){closed=true;disconnect()}};
}

import {randomUUID,createHash} from 'node:crypto';
import {startBailianMedia} from './bailian-media.mjs';
import {meterService} from './ai-accounting.mjs';
import {reserveScript,releaseScript,settleScript} from './wallet-scripts.mjs';
import {ImageOutputRejected,fail} from './teaching/context.ts';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const same=(a,b)=>a.catalogKey===b.catalogKey&&a.providerKey===b.providerKey&&a.catalogRaw===b.catalogRaw&&a.providerRaw===b.providerRaw;
const rates=/^\d{1,4}(?:\.\d{1,4})?$/;
function units(rate){
 if(typeof rate!=='string'||!rates.test(rate)||Number(rate)<=0)fail(409,'校园生图单张积分费率无效。');
 const [whole,frac='']=rate.split('.');
 return Number(whole)*10_000+Number(frac.padEnd(4,'0'));
}

// Only the in-process durable conversation worker calls this function. No
// browser-supplied issuer, billed units, credential, price or image URL.
export async function invokeSchoolImage({actor,request:r,callbacks:cb,env,db,fetcher,outbox,resolve,slot,safety}){
 if(!['教师端','学生端'].includes(actor.role)||!r.imageGeneration||r.courseId!=null||r.image||r.personalStudio||r.service||r.knowledgeOnly||
  typeof r.input!=='string'||!r.input.trim()||r.input.length>2000||!cb.stageImage||!cb.commit||!cb.begin||!cb.verify)
  fail(403,'校园生图需要本人普通私聊的正式任务。');
 await cb.verify();
 const authorized=await resolve(actor,r.modelId,r.revision);
 const max=units(authorized.rate),key=digest([actor.iss,actor.sub,actor.role,r.id]),checksum=digest([key,'school-image-v1',r.modelId,r.revision,r.input]);
 const wallet='wallet:units:'+actor.sub,hold='skill:hold:'+actor.sub,holdId=key+':'+randomUUID(),receipt='school-image:receipt:'+key;
 await safety(r.input);
 const old=await db(['HGET',outbox,actor.sub+':'+r.id]);
 if(old)fail(409,'原任务已执行，请恢复原回执。');
 return slot(authorized.endpoint,cb.signal,async signal=>{
  signal.throwIfAborted();
  await cb.verify();
  if(!same(authorized,await resolve(actor,r.modelId,r.revision)))fail(409,'已发布图片模型发生变化。');
  const now=Date.now(),reserved=Number(await db(['EVAL',reserveScript,2,wallet,hold,now,max,JSON.stringify({id:holdId,units:max,expires:now+240000})]));
  if(reserved!==1)fail(reserved===-1?423:402,reserved===-1?'账户有其他模型任务。':'生图积分不足。');
  let staged,posted=false,postAttempted=false;
  // The resolver rejects with 403/409 only for authoritative role, published
  // revision or credential-binding changes. This check is used strictly
  // before any settlement attempt. A Redis/network error or an ambiguous
  // settlement must retain the original recovery path.
  async function verifyPublished(){
   let current;
   try{current=await resolve(actor,r.modelId,r.revision)}
   catch(e){if(e?.status===403||e?.status===409)throw new ImageOutputRejected(r.id,checksum);throw e}
   if(!same(authorized,current))throw new ImageOutputRejected(r.id,checksum);
  }
  try{
   await cb.begin(checksum);
   let result;
   try{result=await meterService('bailian',authorized.model,run=>startBailianMedia({
    workspace:authorized.workspace,region:authorized.region,credential:authorized.credential,model:authorized.model,task:'image-generation',units:1,
    prompt:r.input,strictSingle:true,fetcher:async(url,opts)=>{
     signal.throwIfAborted();await cb.verify();
     await verifyPublished();
     return run(url,{...opts,signal:AbortSignal.any([signal,opts.signal])});
    }
   }),{fetcher})}catch(e){
    if(e?.definitiveInvalidImage)throw new ImageOutputRejected(r.id,checksum);
    throw e;
   }
   // A fixed per-image fee is earned by one delivered, fully decoded original.
   // Without supplier billing currency/amount do not invent any supplier cost.
   const media=result?.media;
   if(result?.units!==1||!media||!['image/jpeg','image/png'].includes(media.mime)||typeof media.dataBase64!=='string'||
    media.dataBase64.length>4*Math.ceil(5*1024*1024/3))throw new ImageOutputRejected(r.id,checksum);
   const bytes=Buffer.from(media.dataBase64,'base64');
   if(!bytes.length||bytes.toString('base64')!==media.dataBase64)throw new ImageOutputRejected(r.id,checksum);
   signal.throwIfAborted();
   await cb.verify();
   await verifyPublished();
   try{staged=await cb.stageImage(bytes,media.mime)}catch(e){if(e?.status===400)throw new ImageOutputRejected(r.id,checksum);throw e}
   const points=max/10000,response={digest:checksum,text:JSON.stringify({answer:'已生成学习图片。',citations:[],image:staged}),points};
   const entry={id:r.id,userId:actor.sub,model:authorized.model,kind:'image-generation',account:'个人',quantity:1,imageRate:authorized.rate,units:max,time:new Date().toISOString()};
   const keys=[wallet,receipt,'skill:usage','skill:usage:'+actor.sub,hold,outbox,authorized.catalogKey,authorized.providerKey];
   const saved=JSON.stringify(response);
   const [code,value]=await cb.commit(async()=>{
    signal.throwIfAborted();
    postAttempted=true;
    return db(['EVAL',settleScript,keys.length,...keys,max,saved,JSON.stringify(entry),holdId,actor.sub+':'+r.id,saved,
     'school-image-route-v1',authorized.catalogRaw,authorized.providerRaw]);
   });
   if(Number(code)===1){posted=true;return response}
   if(Number(code)===2&&value===saved){posted=true;return response}
   if(Number(code)===0){postAttempted=false;throw new ImageOutputRejected(r.id,checksum)}
   throw Error('Original image settlement unconfirmed');
  }finally{
   // A lost Redis reply could already have charged: do not unpin its original.
   // Reservation release only recognizes this hold, never refunds a posted bill.
   if(staged&&!postAttempted&&!posted)await cb.abandonImage?.(staged).catch(()=>{});
   if(!posted)await db(['EVAL',releaseScript,2,wallet,hold,holdId]).catch(()=>{});
  }
 });
}

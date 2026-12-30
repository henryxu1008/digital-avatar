import {createHash} from 'node:crypto';
import {authenticate,redisClient,recoverScript} from './skill-gateway.mjs';

const fail=(status,message)=>Object.assign(Error(message),{status});
const validId=x=>typeof x==='string'&&/^[-\w.:]{1,128}$/.test(x);
const hash=x=>createHash('sha256').update(x).digest('hex');
import {balanceSnapshotScript,initializeScript,codeScript,awardScript,transferScript} from './wallet-scripts.mjs';
export {awardScript,transferScript};

export function createAccountCredits({env=process.env,redis,teachingPool,automation}={}){
 return async function handle(req,body){
  if(!env.PLATFORM_ORIGIN||req.headers.origin&&req.headers.origin!==new URL(env.PLATFORM_ORIGIN).origin||
   req.method==='POST'&&!req.headers.origin&&!req.headers.authorization)throw fail(403,'请求来源无效。');
  const actor=authenticate(req,env,{allowVisitor:true});
  if(!['教师端','学生端','访客端','管理端'].includes(actor.role))throw fail(403,'账户角色无效。');
  const db=redis||redisClient(env);
  if(req.method==='GET'){
   if(actor.role==='管理端')throw fail(403,'请通过管理端查询指定账户。');
   const snapshot=await db(['EVAL',balanceSnapshotScript,2,'wallet:units:'+actor.sub,'skill:hold:'+actor.sub,Date.now()]);
   const units=Number(snapshot[0]);
   if(!Number.isSafeInteger(units)||units<0)throw fail(503,'账户积分余额异常。');
   return {accountId:actor.sub,balance:units/10000,pending:Number(snapshot[1])===1};
  }
  if(req.method!=='POST'||!body)throw fail(405,'请求方式无效。');
  if(body.actorId!==actor.sub)throw fail(403,'登录账户与当前页面不一致，请重新登录。');
  const manage=actor.role==='管理端'&&Array.isArray(actor.permissions)&&actor.permissions.some(p=>p==='credits:manage'||p==='*');
  if(typeof body.action==='string'&&body.action.startsWith('automation-')){
   if(!manage)throw fail(403,'无积分调度权限。');
   if(!automation)throw fail(503,'未配置服务端积分调度。');
   return automation.handle(actor,body);
  }
  if(['code-create','code-toggle','code-status','code-lookup','code-redeem'].includes(body.action)){
   const code=typeof body.code==='string'?body.code.trim().toUpperCase():'';
   if(!/^[A-Z0-9-]{6,40}$/.test(code)||code.startsWith('DEMO-'))throw fail(400,'兑换码无效。');
   const admin=['code-create','code-toggle','code-status'].includes(body.action);
   if(admin&&!manage||!admin&&!['教师端','学生端'].includes(actor.role))throw fail(403,'无兑换码操作权限。');
   let value='';
   if(body.action==='code-create'){
    if(typeof body.amount!=='number'||body.amount<=0||body.amount>100000||Math.round(body.amount*10000)/10000!==body.amount||
     !Number.isInteger(body.limit)||body.limit<1||body.limit>100000||!Number.isFinite(Date.parse(body.expiresAt))||Date.parse(body.expiresAt)<=Date.now())throw fail(400,'兑换码配置无效。');
    value=JSON.stringify({units:Math.round(body.amount*10000),limit:body.limit,expires:Date.parse(body.expiresAt),enabled:true});
   }
   if(body.action==='code-toggle'){if(typeof body.enabled!=='boolean')throw fail(400,'状态无效。');value=String(body.enabled)}
   const key='account:code:'+hash(code),op=body.action.slice(5);
   if(op==='status'){
    const raw=await db(['GET',key]);if(!raw)return {published:false};
    const config=JSON.parse(raw),uses=Number(await db(['SCARD',key+':users']));
    return {published:true,enabled:config.enabled,uses,limit:config.limit};
   }
   if(!admin){
    const rateKey='account:code:rate:'+actor.sub+':'+Math.floor(Date.now()/60000);
    const attempts=Number(await db(['INCR',rateKey]));
    if(attempts===1)await db(['EXPIRE',rateKey,120]);
    if(attempts>30)throw fail(429,'兑换请求过于频繁，请稍后重试。');
   }
   const result=await db(['EVAL',codeScript,4,key,key+':users','wallet:units:'+actor.sub,'account:ledger:'+actor.sub,
    op,admin?value:actor.sub,Date.now(),new Date().toISOString(),'code:'+hash(code)]);
   if(Number(result[0])!==1)throw fail(Number(result[0])===-2?503:409,'兑换码无效、已使用、已停用或已用完。');
   return {amount:result[1]===undefined?undefined:Number(result[1])/10000};
  }
  if(body.action==='ledger'){
   const id=body.accountId;
   if(!validId(id))throw fail(400,'账户编号无效。');
   if(!manage&&id!==actor.sub)throw fail(403,'无权查看该账户流水。');
   const sources=['account:ledger:','skill:usage:','voice:usage:','payment:ledger:'];
   const lists=await Promise.all(sources.map(prefix=>db(['LRANGE',prefix+id,0,999])));
   const entries=lists.flatMap((rows,index)=>(rows||[]).map(raw=>{
    const row=JSON.parse(raw),amount=index===0?row.units/10000:index===3?row.amount:row.account==='平台'?0:-row.units/10000;
    return {id:String(row.id||row.orderId||''),amount,time:row.time,
     reason:index===0?({initialize:'余额初始化',grant:'管理员发放',redeem:'兑换码兑换','transfer-in':'教师发放','transfer-out':'课程积分发放'}[row.kind]||'积分变动'):
      index===3?(row.amount<0?'充值退款':'充值到账'):row.account==='平台'?'平台承担':index===2?'语音服务':row.kind==='qwen-speech'?'语音服务':'智能服务',
     ...(Number.isSafeInteger(row.courseId)?{courseId:row.courseId}:{})};
   }));
   if(entries.some(e=>!Number.isFinite(e.amount)||!Number.isFinite(Date.parse(e.time))))throw fail(503,'账户流水异常，请联系管理员。');
   entries.sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
   return {entries,truncated:lists.some(rows=>rows.length>=1000)};
  }
  if(body.action==='initialize'){
   if(!manage)throw fail(403,'无账户积分管理权限。');
   if(!validId(body.accountId)||typeof body.amount!=='number'||!Number.isFinite(body.amount)||body.amount<=0||
    !Number.isSafeInteger(Math.round(body.amount*10000))||Math.round(body.amount*10000)/10000!==body.amount)
    throw fail(400,'初始化参数无效。');
   const id=body.accountId,units=Math.round(body.amount*10000);
   const entry=JSON.stringify({id:'initialize:'+id,actor:actor.sub,accountId:id,units,kind:'initialize',time:new Date().toISOString()});
   const keys=['wallet:units:'+id,'skill:hold:'+id,'skill:usage:'+id,'voice:usage:'+id,'payment:ledger:'+id,'account:ledger:'+id];
   if(Number(await db(['EVAL',initializeScript,keys.length,...keys,units,entry]))!==1)
    throw fail(409,'账户已有服务端余额或流水，请核对后使用正常发放。');
   return {accountId:id,balance:body.amount};
  }
  if(body.action==='balances'){
   if(!manage)throw fail(403,'无账户积分管理权限。');
   if(!Array.isArray(body.ids)||body.ids.length>1000||!body.ids.every(validId))throw fail(400,'账户列表无效。');
   const balances=await Promise.all([...new Set(body.ids)].map(async id=>{
    const units=Number(await db(['EVAL',recoverScript,2,'wallet:units:'+id,'skill:hold:'+id,Date.now()]));
    if(!Number.isSafeInteger(units)||units<0)throw fail(503,'账户积分余额异常。');
    return {id,balance:units/10000};
   }));
   return {balances};
  }
  const check=body.action==='transfer-status'&&!!env.SCHOOL_OIDC_ISSUER;
  const transfer=(body.action==='transfer'||check)&&actor.role==='教师端';
  const school=transfer&&!!env.SCHOOL_OIDC_ISSUER;
  if(!(body.action==='grant'&&manage)&&!transfer)throw fail(403,'无积分发放权限。');
  if(!validId(body.id)||body.id.startsWith('auto:')||body.id.startsWith('settlement:')||actor.sub==='wallet-automation'||!Array.isArray(body.ids)||!body.ids.length||body.ids.length>1000||
   !body.ids.every(validId)||new Set(body.ids).size!==body.ids.length||
   typeof body.amount!=='number'||!Number.isFinite(body.amount)||body.amount<=0||body.amount>1000000||
   Math.round(body.amount*10000)/10000!==body.amount||
   body.note!==undefined&&(typeof body.note!=='string'||body.note.length>200))throw fail(400,'发放参数无效。');
  const ids=[...body.ids].sort(),units=Math.round(body.amount*10000);
  if(transfer&&!school&&(!Array.isArray(actor.creditStudentIds)||ids.some(id=>id===actor.sub||!actor.creditStudentIds.includes(id))))
   throw fail(403,'所选学生不在服务端授权范围内。');
  const scope=school?[actor.iss,body.courseId,body.rosterVersion]:[];
  const fingerprint=hash(JSON.stringify([actor.sub,transfer?'transfer':body.action,ids,units,body.note||'',...scope]));
  const time=new Date().toISOString(),keys=['account:grant:'+actor.sub+':'+body.id];
  if(transfer){
   const total=units*ids.length;
   if(!Number.isSafeInteger(total))throw fail(400,'发放总额超出范围。');
   keys.push('wallet:units:'+actor.sub,'account:ledger:'+actor.sub);
   const base={id:body.id,actor:actor.sub,note:body.note||'',time,
    ...(school?{courseId:body.courseId,rosterVersion:body.rosterVersion}:{})};
   const entries=[JSON.stringify({...base,accountId:actor.sub,units:-total,kind:'transfer-out'})];
   for(const id of ids){
    keys.push('wallet:units:'+id,'account:ledger:'+id);
    entries.push(JSON.stringify({...base,accountId:id,units,kind:'transfer-in'}));
   }
   async function settle(){
    if(check){
     const recorded=await db(['GET',keys[0]]);
     if(recorded!==null&&recorded!==fingerprint)throw fail(409,'发放编号已用于其他内容。');
     return {id:body.id,confirmed:recorded===fingerprint,count:ids.length};
    }
    const result=Number(await db(['EVAL',transferScript,keys.length,...keys,fingerprint,total,units,...entries]));
    if(result===0)throw fail(402,'账户积分不足以完成本次发放。');
    if(result===-1)throw fail(409,'发放编号已用于其他内容。');
    if(result!==1&&result!==2)throw fail(503,'账户积分账本异常，请联系管理员。');
    return {id:body.id,applied:result===1,count:ids.length};
   }
   if(!school)return settle();
   if(!teachingPool)throw fail(503,'未配置校园教学服务。');
   const {schoolTransfer}=await import('./teaching/credit-transfer.ts');
   return schoolTransfer(await teachingPool(),actor,body.courseId,body.rosterVersion,ids,check,settle);
  }
  const entries=[];
  for(const id of ids){
   keys.push('wallet:units:'+id,'account:ledger:'+id);
   entries.push(JSON.stringify({id:body.id,actor:actor.sub,accountId:id,units,kind:'grant',note:body.note||'',time}));
  }
  const result=Number(await db(['EVAL',awardScript,keys.length,...keys,fingerprint,units,...entries]));
  if(result===-1)throw fail(409,'发放编号已用于其他内容。');
  if(result===-2)throw fail(503,'账户积分账本异常，请联系管理员。');
  if(result!==1&&result!==2)throw fail(503,'发放状态待核对，请使用原编号重试。');
  return {id:body.id,applied:result===1,count:ids.length};
 };
}

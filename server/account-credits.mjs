import {createHash} from 'node:crypto';
import {authenticate,redisClient,recoverScript,encryptSetting,decryptSetting} from './skill-gateway.mjs';

const fail=(status,message)=>Object.assign(Error(message),{status});
const validId=x=>typeof x==='string'&&/^[-\w.:]{1,128}$/.test(x);
const hash=x=>createHash('sha256').update(x).digest('hex');
import {balanceSnapshotScript,initializeScript,codeScript,awardScript,transferScript} from './wallet-scripts.mjs';
export {awardScript,transferScript};

// Cursors count from the oldest list entry so concurrent LPUSH operations
// cannot move a page boundary. The newest page starts at the initial length.
async function historyPage(db,key,cursor,size=200){
 const count=Number(await db(['LLEN',key]));
 const before=cursor??count;
 if(!Number.isSafeInteger(before)||before<0||before>count)throw fail(409,'流水已变化，请重新读取。');
 const next=Math.max(0,before-size);
 const rows=before?await db(['LRANGE',key,-before,-next-1]):[];
 if(rows.length!==before-next)throw fail(409,'流水已变化，请重新读取。');
 return {rows,next};
}

const acknowledge=`
if redis.call('GET',KEYS[1])~=ARGV[1] then return 0 end
redis.call('SET',KEYS[2],ARGV[1])
return 1`;

async function courseCredits(db,pool,actor,body){
 const {schoolBatch,schoolReceiptPage}=await import('./teaching/credit-transfer.ts');
 const scope=hash(JSON.stringify([actor.iss,actor.sub]));
 const head='course:head:'+scope,ack='course:ack:'+scope;
 if(body.action==='course-receipts'){
  return schoolReceiptPage(pool,actor,async()=>{
   const revision=await db(['GET',head]);
   if(body.seen!==undefined){
    if(!revision||revision!==body.seen||Number(await db(['EVAL',acknowledge,2,head,ack,revision]))!==1)
     throw fail(409,'另一设备刚完成发放，请刷新后核对。');
   }
   const page=await historyPage(db,'account:ledger:'+actor.sub,body.before,50);
   const debits=page.rows.map(raw=>JSON.parse(raw)).filter(row=>row.kind==='transfer-out'&&row.actor===actor.sub&&row.accountId===actor.sub);
   const seen=await db(['GET',ack]);
   if(revision!==await db(['GET',head]))throw fail(409,'另一设备刚完成发放，请刷新后核对。');
   return {debits,data:{revision,unseen:!!revision&&seen!==revision,next:page.next}};
  });
 }
 return schoolBatch(pool,actor,body,async({id,amount,previous},groups)=>{
  const units=Math.round(amount*10000),note='课程积分发放',time=new Date().toISOString();
  const plan={actor:actor.sub,id:'course-plan:'+id,head,ack,previous:previous??'',revision:id,parts:[],
   ...(groups.length===1?{courseId:groups[0].courseId}:{})};
  const keys=['course:receipt:'+scope+':'+id,'wallet:units:'+actor.sub,'account:ledger:'+actor.sub],credits=[];
  for(const {courseId,rosterVersion,classId,ids} of groups){
   const childId=plan.id+':'+courseId;
   const base={id:childId,actor:actor.sub,note,time,courseId,rosterVersion,classId};
   const debit=JSON.stringify({...base,accountId:actor.sub,units:-units*ids.length,kind:'transfer-out',recipientIds:ids});
   // Retain the original one-debit/per-course proof format for P4 auditing.
   const fingerprint=hash(JSON.stringify([actor.sub,'transfer',ids,units,note,actor.iss,courseId,rosterVersion]));
   plan.parts.push({key:'account:grant:'+actor.sub+':'+childId,fingerprint,debit});
   for(const student of ids){
    keys.push('wallet:units:'+student,'account:ledger:'+student);
    credits.push(JSON.stringify({...base,accountId:student,units,kind:'transfer-in'}));
   }
  }
  const fingerprint=hash(JSON.stringify([scope,id,previous,units,groups]));
  const result=Number(await db(['EVAL',transferScript,keys.length,...keys,fingerprint,units*credits.length,units,JSON.stringify(plan),...credits]));
  if(result===0)throw fail(402,'账户积分不足以完成本次发放。');
  if(result===-1)throw fail(409,'发放编号已用于其他内容。');
  if(result===-3)throw fail(409,'发放记录已更新，请先核对原批次。');
  if(result!==1&&result!==2)throw fail(503,'发放状态待核对，请使用原编号重试。');
  return {id,applied:result===1,count:credits.length,receipts:groups.map(g=>({id:plan.id+':'+g.courseId,courseId:g.courseId,count:g.ids.length}))};
 });
}

const listCodes=`
local rows={}
for i,key in ipairs(KEYS) do
 rows[i]={redis.call("GET",key),redis.call("SCARD",key..":users")}
end
return rows`;

async function codePage(env,db,actor,before){
 const index='school:credit-codes:'+hash(actor.iss);
 const {rows:keys,next}=await historyPage(db,index,before,100);
 if(!keys.every(k=>/^account:code:[a-f0-9]{64}$/.test(k)))throw fail(503,'兑换码目录异常。');
 const rows=keys.length?await db(['EVAL',listCodes,keys.length,...keys]):[];
 const codes=rows.map(([raw,uses],i)=>{
  const {sealed,units,kind,limit,createdAt,expires,enabled,version}=JSON.parse(raw);
  const code=decryptSetting(sealed,env,index+':'+keys[i]);
  if(keys[i]!=='account:code:'+hash(code))throw fail(503,'兑换码状态待核对。');
  return {code,amount:units/10000,uses:Number(uses),kind,limit,createdAt,expiresAt:new Date(expires).toISOString(),enabled,version};
 });
 return {codes,next};
}

async function creditDifferences(client,actor,body,db){
 const {latestDifferences}=await import('./teaching/credit-management.ts');
 const {run,differences}=await latestDifferences(client,actor);
 const review=body.action==='review-difference';
 const key=id=>'school:wallet-review:'+hash(JSON.stringify([actor.iss,run,id]));
 const fingerprint=a=>hash(JSON.stringify([run,a.accountId,a.expectedUnits,a.unexplainedUnits]));
 if(review){
  const a=differences.find(d=>d.accountId===body.ownerId);
  if(!a||fingerprint(a)!==body.fingerprint)throw fail(409,'核账结果已更新，请重新核对。');
  const reason=typeof body.reason==='string'?body.reason.trim():'';
  if(!reason||reason.length>1000)throw fail(400,'请填写有效核查说明。');
  const entry={ownerId:a.accountId,fingerprint:body.fingerprint,reason,reviewerId:actor.sub,time:new Date().toISOString()};
  if(!await db(['SET',key(a.accountId),JSON.stringify(entry),'NX'])){
   const old=JSON.parse(await db(['GET',key(a.accountId)]));
   if(old?.reviewerId!==actor.sub||old?.reason!==reason)throw fail(409,'本次差异已有核查意见，请刷新查看。');
  }
  return {saved:true};
 }
 const total=differences.length,pages=Math.max(1,Math.ceil(total/15));
 const current=Number.isInteger(body.page)&&body.page>0?Math.min(pages,body.page):1;
 const selected=differences.slice((current-1)*15,current*15);
 const notes=selected.length?await db(['MGET',...selected.map(a=>key(a.accountId))]):[];
 const rows=selected.map((a,i)=>({ownerId:a.accountId,name:a.accountId,
  balance:(a.expectedUnits-a.unexplainedUnits)/10000,ledgerTotal:a.expectedUnits/10000,difference:-a.unexplainedUnits/10000,
  fingerprint:fingerprint(a),review:notes[i]?JSON.parse(notes[i]):undefined}));
 return {rows,current,total,pages};
}

export function createAccountCredits({env=process.env,redis,teachingPool,automation}={}){
 return async function handle(req,body){
  if(!env.PLATFORM_ORIGIN||req.headers.origin&&req.headers.origin!==new URL(env.PLATFORM_ORIGIN).origin||
   req.method==='POST'&&!req.headers.origin&&!req.headers.authorization)throw fail(403,'请求来源无效。');
  const actor=authenticate(req,env,{allowVisitor:true});
  if(!['教师端','学生端','访客端','管理端'].includes(actor.role))throw fail(403,'账户角色无效。');
  const db=redis||redisClient(env);
  if(env.SCHOOL_OIDC_ISSUER&&req.method==='POST'&&body&&!['course-transfer','transfer','transfer-status','course-receipts'].includes(body.action)&&
     !String(body.action).startsWith('automation-')){
   if(!teachingPool)throw fail(503,'未配置校园账户服务。');
   const {creditScope}=await import('./teaching/credit-management.ts');
   return creditScope(await teachingPool(),actor,body,client=>dispatch(req,body,db,actor,client));
  }
  return dispatch(req,body,db,actor);
 };
 async function dispatch(req,body,db,actor,client){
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
  if(['credit-directory','credit-grants','code-list','credit-differences','review-difference'].includes(body.action)){
   if(!manage||!client)throw fail(403,'没有校园积分管理权限。');
   if(body.action==='credit-directory'){
    const {creditDirectory}=await import('./teaching/credit-management.ts');
    return creditDirectory(client,actor,body);
   }
   if(body.action==='code-list')return codePage(env,db,actor,body.before);
   if(body.action==='credit-grants'){
    if(body.automatic){
     const cursor=body.cursor;
     if(cursor!==undefined&&typeof cursor!=='string')throw fail(400,'记录页码无效。');
     const {rows}=await client.query(`SELECT actor,business_id,detail FROM teaching.wallet_automation_awards
      WHERE iss=$1 AND ($2::text IS NULL OR business_id>$2) ORDER BY business_id LIMIT 200`,[actor.iss,cursor??null]);
     return {rows:rows.map(({detail,actor,business_id})=>({...detail,actor,id:business_id})),next:rows.length===200?rows.at(-1).business_id:null};
    }
    const key='school:allocations:'+hash(actor.iss);
    const data=await historyPage(db,key,body.before,40);
    return {records:data.rows.map(row=>JSON.parse(row)),next:data.next,revision:data.next+data.rows.length};
   }
   return creditDifferences(client,actor,body,db);
  }
  if(['code-create','code-toggle','code-status','code-lookup','code-redeem','code-receipt'].includes(body.action)){
   const code=typeof body.code==='string'?body.code.trim().toUpperCase():'';
   if(!/^[A-Z0-9-]{6,40}$/.test(code)||code.startsWith('DEMO-'))throw fail(400,'兑换码无效。');
   const admin=['code-create','code-toggle','code-status'].includes(body.action);
   if(admin&&!manage||!admin&&!['教师端','学生端'].includes(actor.role))throw fail(403,'无兑换码操作权限。');
   let value='';
   if(body.action==='code-create'){
    if(typeof body.amount!=='number'||body.amount<=0||body.amount>100000||Math.round(body.amount*10000)/10000!==body.amount||
     !Number.isInteger(body.limit)||body.limit<1||body.limit>100000||!Number.isFinite(Date.parse(body.expiresAt))||Date.parse(body.expiresAt)<=Date.now())throw fail(400,'兑换码配置无效。');
    const kind=body.kind??'赠送';
    if(!['赠送','订阅','充值'].includes(kind))throw fail(400,'积分类型无效。');
    const sealed=client?encryptSetting(code,env,'school:credit-codes:'+hash(actor.iss)+':account:code:'+hash(code)):undefined;
    value=JSON.stringify({units:Math.round(body.amount*10000),limit:body.limit,expires:Date.parse(body.expiresAt),enabled:true,kind,sealed,version:1,createdAt:new Date().toISOString()});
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
   const keys=[key,key+':users','wallet:units:'+actor.sub,'account:ledger:'+actor.sub];
   if(client&&op==='create')keys.push('school:credit-codes:'+hash(actor.iss));
   if(client&&op==='toggle'&&!Number.isSafeInteger(body.version))throw fail(409,'请刷新兑换码状态后操作。');
   const result=await db(['EVAL',codeScript,keys.length,...keys,
    op,admin?value:actor.sub,Date.now(),new Date().toISOString(),'code:'+hash(code),
    ...(client&&op==='toggle'?[body.version]:[])]);
   if(op==='receipt')return {redeemed:Number(result[0])===1};
   if(Number(result[0])===-3)throw fail(409,'兑换码已在其他设备更新，请刷新后核对。');
   if(Number(result[0])!==1)throw fail(Number(result[0])===-2?503:409,'兑换码无效、已使用、已停用或已用完。');
   return {amount:result[1]===undefined?undefined:Number(result[1])/10000};
  }
  if(body.action==='course-transfer'||body.action==='course-receipts'){
   if(!env.SCHOOL_OIDC_ISSUER||actor.role!=='教师端')throw fail(403,'仅校园任课教师可办理课程发放。');
   if(!teachingPool)throw fail(503,'未配置校园教学服务。');
   return courseCredits(db,await teachingPool(),actor,body);
  }
  if(body.action==='ledger'){
   const id=body.accountId;
   if(!validId(id))throw fail(400,'账户编号无效。');
   if(!manage&&id!==actor.sub)throw fail(403,'无权查看该账户流水。');
   const sources=['account:ledger:','skill:usage:','voice:usage:','payment:ledger:'];
   if(body.before!==undefined&&(!Array.isArray(body.before)||body.before.length!==sources.length||
     !body.before.every(n=>Number.isSafeInteger(n)&&n>=0)))throw fail(400,'流水页码无效。');
   const pages=body.paged===true?await Promise.all(sources.map((prefix,i)=>historyPage(db,prefix+id,body.before?.[i]))):null;
   const lists=pages?pages.map(p=>p.rows):await Promise.all(sources.map(prefix=>db(['LRANGE',prefix+id,0,999])));
   const entries=lists.flatMap((rows,index)=>(rows||[]).map(raw=>{
    const row=JSON.parse(raw),amount=index===0?row.units/10000:index===3?row.amount:row.account==='平台'?0:-row.units/10000;
    return {id:String(row.id||row.orderId||''),amount,time:row.time,
     reason:index===0?({initialize:'余额初始化',grant:'管理员发放',redeem:'兑换码兑换','transfer-in':'教师发放','transfer-out':'课程积分发放'}[row.kind]||'积分变动'):
      index===3?(row.amount<0?'充值退款':'充值到账'):row.account==='平台'?'平台承担':index===2?'语音服务':row.kind==='qwen-speech'?'语音服务':'智能服务',
     ...(Number.isSafeInteger(row.courseId)?{courseId:row.courseId}:{})};
   }));
   if(entries.some(e=>!Number.isFinite(e.amount)||!Number.isFinite(Date.parse(e.time))))throw fail(503,'账户流水异常，请联系管理员。');
   entries.sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
   if(pages)return {entries,truncated:false,next:pages.some(p=>p.next)?pages.map(p=>p.next):null};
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
  if(!validId(body.id)||body.id.startsWith('course-plan:')||body.id.startsWith('auto:')||body.id.startsWith('settlement:')||actor.sub==='wallet-automation'||!Array.isArray(body.ids)||!body.ids.length||body.ids.length>1000||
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
   async function settle(course){
    if(check){
     const recorded=await db(['GET',keys[0]]);
     if(recorded!==null&&recorded!==fingerprint)throw fail(409,'发放编号已用于其他内容。');
     return {id:body.id,confirmed:recorded===fingerprint,count:ids.length};
    }
    if(course)entries[0]=JSON.stringify({...JSON.parse(entries[0]),classId:course.class_id,recipientIds:ids});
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
  if(client){
   if(!Number.isSafeInteger(body.previous)||body.previous<0||!['教师端','学生端','访客端'].includes(body.role))
    throw fail(409,'请先核对发放记录和当前账户类型。');
   const record=JSON.stringify({id:body.id,actorId:actor.sub,role:body.role,amount:body.amount,note:body.note,time,ids});
   entries.push(JSON.stringify({key:'school:allocations:'+hash(actor.iss),previous:body.previous,record}));
  }
  const result=Number(await db(['EVAL',awardScript,keys.length,...keys,fingerprint,units,...entries]));
  if(result===-3)throw fail(409,'另一设备已完成发放，请核对最新记录后再操作。');
  if(result===-1)throw fail(409,'发放编号已用于其他内容。');
  if(result===-2)throw fail(503,'账户积分账本异常，请联系管理员。');
  if(result!==1&&result!==2)throw fail(503,'发放状态待核对，请使用原编号重试。');
  return {id:body.id,applied:result===1,count:ids.length};
 };
}

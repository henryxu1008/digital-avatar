import {createHash} from 'node:crypto';
import {marketAccrual} from './market-accrual.mjs';

const sha=value=>createHash('sha256').update(value).digest('hex');
const integer=Number.isSafeInteger;
const account=id=>typeof id==='string'&&/^[-\w.:]{1,128}$/.test(id);
const validId=id=>typeof id==='string'&&id.length>0&&id.length<=1000;
const nonnegative=n=>integer(n)&&n>=0;
const parse=raw=>{try{return JSON.parse(raw)}catch{return null}};
const sourceNames={'account:ledger':'account','skill:usage':'skill','voice:usage':'voice','payment:ledger':'payment'};
const ledger=/^(account:ledger|payment:ledger|skill:usage|voice:usage):(.*)$/;
const scalar=/^(wallet:units|skill:hold|account:grant|teaching:reward|payment:credited|payment:reversed):/;
const codes=/^account:code:[0-9a-f]{64}(:users)?$/;
const globalUsage=key=>key==='skill:usage'||key==='voice:usage';
const routes={
 skill:['generation'],course:['course-qa','course-teaching','course-studio','course-quiz','avatar-knowledge-graph'],
 chat:['general-chat','avatar-test-chat','market-ai-chat','review-ai-chat'],speech:['qwen-speech'],
 media:['image-generation','video-generation'],voice:['clone','preview','review-preview'],probe:['connection-test']
};

// Scan an isolated, quiescent school snapshot. Never call the account API:
// even its GET can release a hold. A second pass detects moving inputs and
// invalidates the whole import. It cannot replace stopping writers for cutover.
async function snapshot(redis,size,visit){
 const hash=createHash('sha256'),strings=[];
 const note=(...values)=>hash.update(JSON.stringify(values)+'\n');
 async function scan(command){
  const members=new Set();
  let cursor='0';
  do{
   const page=await redis([...command,cursor,'COUNT',size]);
   if(!Array.isArray(page)||!/^\d+$/.test(page[0])||!Array.isArray(page[1]))throw Error('积分核账扫描结果无效。');
   cursor=String(page[0]);
   for(const item of page[1]){
    if(command[0]==='SSCAN'||ledger.test(item)||globalUsage(item)||scalar.test(item)||codes.test(item))members.add(item);
   }
  }while(cursor!=='0');
  return [...members].sort();
 }
 for(const key of await scan(['SCAN'])){
  if(ledger.test(key)||globalUsage(key)){
   const count=await redis(['LLEN',key]);
   if(!nonnegative(count)||!count)throw Error('积分流水长度无效，请停写后重试。');
   note(key,count);
   for(let index=0;index<count;index+=size){
    const end=Math.min(index+size,count);
    const rows=await redis(['LRANGE',key,index,end-1]);
    if(!Array.isArray(rows)||rows.length!==end-index)throw Error('核账时积分流水已变化，请停写后重试。');
    note(rows);
    if(visit)for(const [offset,raw] of rows.entries())await visit(key,raw,index+offset,count-index-offset);
   }
  }else if(codes.test(key)&&key.endsWith(':users')){
   const members=await scan(['SSCAN',key]);
   note(key,members);
   if(visit)for(const id of members)await visit(key,id);
  }else strings.push(key);
 }
 for(let index=0;index<strings.length;index+=size){
  const batch=strings.slice(index,index+size);
  const results=await redis(['MGET',...batch]);
  if(!Array.isArray(results)||results.length!==batch.length)throw Error('积分凭证读取不完整。');
  note(batch,results);
  if(visit)for(const [i,key] of batch.entries())await visit(key,results[i]);
 }
 return hash.digest('hex');
}

const blank=()=>({entries:0,creditUnits:0,debitUnits:0,usageUnits:0,freeUnits:0,marketUnits:0});
const balances=()=>({...blank(),openingUnits:0,availableUnits:0,heldUnits:0,expiredUnits:0,expectedUnits:0,differenceUnits:0,unexplainedUnits:0});
function add(target,fields){
 for(const [key,n] of Object.entries(fields)){
  if(!integer(target[key]+n))throw RangeError('积分合计超出安全范围，请按账户分批核对。');
  target[key]+=n;
 }
}
function summarize(entry){
 const {deltaUnits,usageUnits,kind,free}=entry;
 return {entries:1,creditUnits:Math.max(0,deltaUnits),debitUnits:Math.max(0,-deltaUnits),usageUnits,
  freeUnits:free?usageUnits:0,marketUnits:kind==='market-ai-chat'?-deltaUnits:0};
}
function group(map,key,fields){
 if(!map.has(key))map.set(key,blank());
 add(map.get(key),fields);
}
function collect(map,key,value){
 if(!map.has(key))map.set(key,[]);
 map.get(key).push(value);
}

// onEntry is a staging sink. Discard/quarantine the staged run on error or
// ok=false. index is the LPUSH offset (newest=0), never an idempotency key.
export async function auditWallet(redis,{issuer,now=Date.now(),pageSize=500,openingUnits={},courseClasses={},onEntry}={}){
 if(!integer(pageSize)||pageSize<1||pageSize>10000||!nonnegative(now))throw Error('积分核账参数无效。');
 const issues=[],totals=balances(),accounts=new Map(),courses=new Map(),classes=new Map();
 const accrualTotals=()=>({entries:0,chargedUnits:0,authorUnits:0,platformUnits:0,commissionUnits:0});
 const performance={accrued:accrualTotals(),unverified:{entries:0,chargedUnits:0}},authors=new Map();
 const markers=new Map(),expected=new Map(),operations=new Map(),usage=new Map(),orders=new Map(),unique=new Map();
 const wallets=new Set(),required=new Set();
 const get=id=>{
  if(!accounts.has(id))accounts.set(id,{accountId:id,...balances(),ok:true});
  return accounts.get(id);
 };
 function flag(code,origin){
  const {accountId=null,key,index,digest}=origin;
  issues.push({accountId,code,key,...(index!==undefined?{index,digest}:{})});
  if(accountId!==null)get(accountId).ok=false;
 }
 for(const [id,n] of openingUnits instanceof Map?openingUnits:Object.entries(openingUnits)){
  if(!account(id)||!nonnegative(n))throw Error('期初积分清单无效。');
  get(id).openingUnits=n;
  required.add(id);
 }
 const mapping=courseClasses instanceof Map?courseClasses:new Map(Object.entries(courseClasses).map(([k,v])=>[Number(k),v]));
 function once(parts,src){
  const id=JSON.stringify(parts),prior=unique.get(id);
  if(prior){
   if(prior.accountId!==src.accountId)flag('duplicate',prior);
   flag('duplicate',src);
  }else unique.set(id,src);
 }
 function proof(key,value,origins){
  expected.set(key,{value,origins});
 }
 function usageCopy(src,global){
  const state=usage.get(src.digest)??{count:0,src};
  state.count+=global?1:-1;
  usage.set(src.digest,state);
 }
 function readScalar(key,raw){
  if(key.startsWith('wallet:units:')||key.startsWith('skill:hold:')){
   const accountId=key.slice(key.startsWith('wallet:')?'wallet:units:'.length:'skill:hold:'.length),src={accountId,key};
   if(!account(accountId))return flag('account-id',{key});
   const target=get(accountId);
   if(key.startsWith('wallet:')){
    wallets.add(accountId);
    if(typeof raw!=='string'||!/^(0|[1-9]\d*)$/.test(raw)||!nonnegative(Number(raw)))return flag('balance',src);
    target.availableUnits=Number(raw);
   }else{
    required.add(accountId);
    const hold=parse(raw);
    if(!validId(hold?.id)||!hold.id.startsWith(accountId+':')||!nonnegative(hold.units)||!integer(hold.expires))return flag('hold',src);
    if(hold.expires<=now){target.expiredUnits=hold.units;flag('expired-hold',src)}
    else target.heldUnits=hold.units;
   }
   return;
  }
  if(codes.test(key)){
   if(key.endsWith(':users'))markers.set(JSON.stringify([key,raw]),{key,accountId:account(raw)?raw:null,value:true});
   else{
    const code=parse(raw);
    if(!integer(code?.units)||code.units<=0||!integer(code.limit)||code.limit<=0)return flag('redeem-config',{key});
    markers.set(key,{key,value:code.units,limit:code.limit});
   }
   return;
  }
  const payment=key.startsWith('payment:'),owner=payment?parse(raw)?.owner:undefined;
  markers.set(key,{key,accountId:account(owner)?owner:null,value:payment&&typeof raw==='string'?sha(raw):raw});
 }
 async function readLedger(key,raw,index,ordinal){
  const global=globalUsage(key),[,type,owner]=global?[null,key]:ledger.exec(key);
  const row=parse(raw),source=sourceNames[type],digest=sha(raw);
  const accountId=global?row?.userId:owner,src={key,index,ordinal,digest,accountId:account(accountId)?accountId:null};
  if(!row||!account(accountId)||typeof row.time!=='string'||!Number.isFinite(Date.parse(row.time)))return flag('invalid-row',src);
  const {time,courseId,actor,aiInvocation}=row;
  const classId=row.classId??mapping.get(courseId);
  if(courseId!==undefined&&(!integer(courseId)||courseId<1)||classId!==undefined&&!validId(classId)||
   actor!==undefined&&!account(actor)||aiInvocation!==undefined&&!validId(aiInvocation))return flag('invalid-scope',src);
  let {id,kind}=row,deltaUnits=0,usageUnits=0,free=false;
  if(source==='account'){
   if(row.accountId!==accountId||!validId(id)||!integer(row.units)||!row.units||
    (kind==='transfer-out')!==(row.units<0))return flag('invalid-account-entry',src);
   deltaUnits=row.units;
   once([source,actor,id,accountId],src);
   if(kind==='initialize'){
    if(ordinal!==1||id!=='initialize:'+accountId||!actor||get(accountId).openingUnits)flag('initialization',src);
   }else if(kind==='redeem'){
    if(actor||!/^code:[a-f0-9]{64}$/.test(id))return flag('redeem-id',src);
    const code='account:'+id;
    proof(JSON.stringify([code+':users',accountId]),true,[src]);
    collect(operations,code,{...src,units:deltaUnits});
   }else if(['grant','transfer-in','transfer-out'].includes(kind)){
    const selfReward=!actor&&kind==='grant'&&courseId===undefined&&
     /^exp-self-reward:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(id);
    const reward=selfReward||!actor&&/^exp-(teacher-)?reward:/.test(id);
    if(!actor&&!reward)return flag('missing-actor',src);
    if(row.note!==undefined&&typeof row.note!=='string')return flag('invalid-account-entry',src);
    if(id.startsWith('auto:'))once(['automatic',id],src);
    const marker=reward?'teaching:reward:'+sha(issuer||'')+':'+id:'account:grant:'+actor+':'+id;
    collect(operations,marker,{...src,actor,courseId,selfReward,kind,units:deltaUnits,note:row.note||'',version:row.rosterVersion});
   }else return flag('unknown-kind',src);
  }else if(source==='payment'){
   const reversal=kind==='refund',units=Math.round(row.amount*10000);
   if(row.owner!==accountId||!validId(row.orderId)||!integer(units)||units/10000!==row.amount||
    (reversal?(units>=0||id!=='refund:'+row.orderId):(units<=0||kind!==undefined)))return flag('invalid-payment',src);
   kind=reversal?'refund':'payment';
   id=reversal?id:row.orderId;
   deltaUnits=units;
   once([source,kind,row.orderId],src);
   const marker=(reversal?'payment:reversed:':'payment:credited:')+row.orderId;
   proof(marker,digest,[src]);
   collect(orders,row.orderId,{...src,units,kind,channel:row.channel});
  }else{
   const route=Object.keys(routes).find(name=>routes[name].includes(kind));
   if(!route||(route==='voice')!==(source==='voice'))return flag('unknown-kind',src);
   if(row.userId!==accountId||!validId(id)||!id.startsWith(accountId+':')||!nonnegative(row.units)||
    !['平台','个人'].includes(row.account))return flag('invalid-usage',src);
   free=row.account==='平台';
   if((route==='course'&&free)||(route==='chat'&&free!==(kind==='review-ai-chat'))||
    (route==='voice'&&free!==(kind==='review-preview')))return flag('invalid-usage',src);
   if(route==='probe'){
    if(!global||!free)return flag('invalid-probe',src);
   }else{
    usageCopy(src,global);
    if(global)return;
   }
   once([source,route,id],src);
   if(aiInvocation)once(['ai',aiInvocation],src);
   usageUnits=row.units;
   if(!free)deltaUnits=-usageUnits;
  }
  if(deltaUnits)required.add(accountId);
  const entry={...src,source:global?'probe':source,id,kind,deltaUnits,usageUnits,free,time,...(actor?{actor}:{}),
   ...(courseId?{courseId}:{}),...(classId?{classId}:{}),...(aiInvocation?{aiInvocation}:{}),
   ...(source==='payment'?{orderId:row.orderId}:{})};
  const fields=summarize(entry);
  if(kind==='market-ai-chat'&&!free){
   const result=marketAccrual(row);
   entry.performance=result;
   if(result.status==='accrued'){
    const {ownerId,authorUnits,platformUnits,commissionUnits}=result;
    const shares={entries:1,chargedUnits:usageUnits,authorUnits,platformUnits,commissionUnits};
    if(!authors.has(ownerId))authors.set(ownerId,accrualTotals());
    add(authors.get(ownerId),shares);
    add(performance.accrued,shares);
   }else add(performance.unverified,{entries:1,chargedUnits:usageUnits});
  }
  add(get(accountId),fields);
  if(courseId)group(courses,courseId,fields);
  if(classId)group(classes,classId,fields);
  if(onEntry)await onEntry(entry);
 }
 const digest=await snapshot(redis,pageSize,(key,raw,index,ordinal)=>index===undefined?readScalar(key,raw):readLedger(key,raw,index,ordinal));
 if(digest!==await snapshot(redis,pageSize))flag('snapshot-changed',{key:'*'});
 // A transfer has one debit and one or more credits. Rebuild the exact
 // historical idempotency fingerprint from every recipient, not just the sum.
 for(const [key,rows] of operations){
  const first=rows[0];
  if(key.startsWith('account:code:')){
   for(const row of rows)if(markers.get(key)?.value!==row.units)flag('redeem-units',row);
   if(rows.length>markers.get(key)?.limit)for(const row of rows)flag('redeem-limit',row);
   continue;
  }
  const reward=key.startsWith('teaching:'),transfer=rows.some(r=>r.kind==='transfer-out'||r.kind==='transfer-in');
  const debits=rows.filter(r=>r.units<0),credits=rows.filter(r=>r.units>0);
  const recipients=credits.map(r=>r.accountId).sort(),units=credits[0]?.units;
  const {actor,courseId,version,note}=first;
  const scope=courseId===undefined?[]:[issuer,courseId,version];
  if(!recipients.length||debits.length!==(transfer?1:0)||rows.some(r=>r.actor!==actor||r.courseId!==courseId||
    r.version!==version||r.note!==note)||credits.some(r=>r.kind!==(transfer?'transfer-in':'grant')||r.units!==units)||
    transfer&&(debits[0]?.units!==-units*recipients.length||recipients.includes(debits[0]?.accountId)||!reward&&debits[0]?.accountId!==actor)||
    reward&&(!courseId&&!first.selfReward||!issuer||recipients.length!==1)||!reward&&courseId!==undefined&&(!transfer||!issuer||!integer(version)||version<1)){
   for(const row of rows)flag('operation-mismatch',row);
  }
  const fingerprint=reward?JSON.stringify([courseId,recipients[0],debits[0]?.accountId??null,units]):
   sha(JSON.stringify([actor,transfer?'transfer':'grant',recipients,units,note,...scope]));
  proof(key,fingerprint,rows);
 }
 for(const [key,{value,origins}] of expected){
  if(markers.get(key)?.value!==value)for(const src of origins)flag(markers.has(key)?'proof-mismatch':'missing-proof',src);
 }
 for(const [key,src] of markers)if(!expected.has(key)&&!codes.test(key))flag('orphan-proof',src);
 for(const {count,src} of usage.values())if(count)flag('usage-copy',src);
 for(const rows of orders.values()){
  const credit=rows.find(r=>r.kind==='payment'),refund=rows.find(r=>r.kind==='refund');
  if(refund&&(!credit||credit.accountId!==refund.accountId||credit.units!==-refund.units||
   credit.channel!==refund.channel||credit.ordinal>=refund.ordinal))
   for(const row of rows)flag('refund-mismatch',row);
 }
 for(const [accountId,r] of accounts){
  const src={accountId,key:'wallet:units:'+accountId};
  if(required.has(accountId)&&!wallets.has(accountId))flag('missing-balance',src);
  add(r,{expectedUnits:r.openingUnits});
  add(r,{expectedUnits:r.creditUnits-r.debitUnits});
  add(r,{differenceUnits:r.expectedUnits-r.availableUnits-r.heldUnits});
  add(r,{unexplainedUnits:r.differenceUnits-r.expiredUnits});
  if(r.unexplainedUnits)flag('balance-mismatch',src);
  for(const key of Object.keys(totals))add(totals,{[key]:r[key]});
 }
 return {ok:issues.length===0,digest,totals,issues,accounts:[...accounts.values()],
  performance:{...performance,byOwner:[...authors].map(([ownerId,r])=>({ownerId,...r}))},
  groups:{courses:[...courses].map(([courseId,r])=>({courseId,...r})),classes:[...classes].map(([classId,r])=>({classId,...r}))}};
}

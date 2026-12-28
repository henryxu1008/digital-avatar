import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import type {Ledger} from './identity.ts';

export const balanceKinds=['赠送','订阅','充值','收益'] as const;
type Kind=typeof balanceKinds[number];
type Totals={count:number;incomeUnits:number;expenseUnits:number};
type ClassTotals=Totals&{courses:Record<number,true>};
type CourseTotals={grantedUnits:number;usedUnits:number;months:Record<string,number>};

// Only receipts needed by synchronous business rules stay in the read model.
// A normal debit, voice usage or batch allocation never becomes a resident row.
// Keep this object JSON serializable for interrupted mixed editor writes.
export type LedgerIndex=Totals&{
 maxId:number;
 unitsByKind:Record<Kind,number>;
 courses:Record<number,CourseTotals>;
 classes:Record<string,ClassTotals>;
 controls:Ledger[];
 avatarTestIds:string[];
 fingerprint:string;
};
const indexes=new WeakMap<Ledger[],LedgerIndex>();
const views=new WeakMap<LedgerIndex,Ledger[]>();
export const storedLedgerIndex=(rows:Ledger[])=>indexes.get(rows);
export const ledgerIndex=(rows:Ledger[])=>storedLedgerIndex(rows)??buildLedgerIndex(rows);
export function ledgerView(index:LedgerIndex){
 let rows=views.get(index);
 if(!rows){
  rows=index.controls.slice();
  indexes.set(rows,index);
  views.set(index,rows);
 }
 return rows;
}

// Pending rows must remain an exact prefix in front of the same tail objects.
// They are removed by the storage layer once their transaction is committed.
export function prependLedger(rows:Ledger[],item:Ledger|Ledger[]){
 const prefix=Array.isArray(item)?item:[item];
 if(!prefix.length)return rows;
 const next=[...prefix,...rows],index=storedLedgerIndex(rows);
 if(index)indexes.set(next,extendLedgerIndex(index,prefix));
 return next;
}

const monthFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit'});
export function campusMonth(date:Date){
 const parts=monthFormatter.formatToParts(date);
 return parts.find(p=>p.type==='year')!.value+'-'+parts.find(p=>p.type==='month')!.value;
}

function accumulate(t:Totals,amount:number){
 t.count++;
 if(amount>0)t.incomeUnits+=amount;
 else t.expenseUnits-=amount;
}
function allocate(units:Record<Kind,number>,amount:number,parts:Ledger['walletParts'],kind?:Kind){
 const valid=!!parts&&balanceKinds.every(k=>Number.isFinite(parts[k]??0)&&(parts[k]??0)>=0)&&
  balanceKinds.reduce((n,k)=>n+Math.round((parts[k]||0)*10000),0)===Math.abs(amount);
 if(amount>=0){
  if(valid)for(const k of balanceKinds)units[k]+=Math.round((parts![k]||0)*10000);
  else units[kind||'赠送']+=amount;
  return;
 }
 let remaining=-amount;
 if(valid&&balanceKinds.every(k=>units[k]>=Math.round((parts![k]||0)*10000))){
  for(const k of balanceKinds){const use=Math.round((parts![k]||0)*10000);units[k]-=use;remaining-=use}
 }
 for(const k of balanceKinds){
  const use=Math.min(remaining,Math.max(0,units[k]));units[k]-=use;remaining-=use;
 }
 // Historical charges may lack attribution or predate the initial credit.
 if(remaining)units['赠送']-=remaining;
}

const encoder=new TextEncoder();
function extendFingerprint(previous:string,id:number,amount:number){
 return bytesToHex(sha256(encoder.encode(JSON.stringify([previous,id,amount]))));
}
// Earlier reviews saved an ordered [balance, [[id,amount], ...]] snapshot.
// Compare it once per review without reading any missing ledger rows.
export function matchesLegacyReview(fingerprint:string,points:number,index:LedgerIndex){
 try{
  const [balance,rows]=JSON.parse(fingerprint);
  if(balance!==points||!Array.isArray(rows)||rows.length!==index.count)return false;
  let stamp='';
  for(let i=rows.length-1;i>=0;i--){
   const [id,amount]=rows[i];
   stamp=extendFingerprint(stamp,id,amount);
  }
  return stamp===index.fingerprint;
 }catch{return false}
}
const testMarker='分身对话测试 · ';
export function avatarTestRecorded(rows:Ledger[],id:string){
 const index=storedLedgerIndex(rows);
 return index?index.avatarTestIds.includes(id):rows.some(l=>l.reason.startsWith(testMarker)&&l.reason.slice(testMarker.length).split(' · ',1)[0]===id);
}
export function extendLedgerIndex(index:LedgerIndex,prefix:Ledger[]):LedgerIndex{
 if(!prefix.length)return index;
 const result={...index,unitsByKind:{...index.unitsByKind},courses:{...index.courses},classes:{...index.classes}};
 const controls:Ledger[]=[],testIds:string[]=[];
 for(const row of prefix){
  if(!Number.isFinite(row.id)||!Number.isFinite(row.amount)||
   row.courseId!==undefined&&!Number.isFinite(row.courseId)||row.grantCourseId!==undefined&&!Number.isFinite(row.grantCourseId)||
   row.walletKind!==undefined&&!balanceKinds.includes(row.walletKind))throw Error('学习记录缺失或格式错误，请检查浏览器数据。');
  result.maxId=Math.max(result.maxId,row.id);
  const units=Math.round(row.amount*10000),course=row.courseId??row.grantCourseId;
  accumulate(result,units);
  if(row.classId){
   const key=JSON.stringify([row.classId]);
   let c=result.classes[key];
   if(!c)c=result.classes[key]={count:0,incomeUnits:0,expenseUnits:0,courses:{}};
   else if(c===index.classes[key])c=result.classes[key]={...c,courses:{...c.courses}};
   accumulate(c,units);
   if(course!==undefined)c.courses[course]=true;
  }
  if(course!==undefined){
   let c=result.courses[course];
   if(!c)c=result.courses[course]={grantedUnits:0,usedUnits:0,months:{}};
   else if(c===index.courses[course])c=result.courses[course]={...c,months:{...c.months}};
   if(row.courseId!==undefined){
    if(units<0)c.usedUnits-=units;
    if(row.grantId&&units>0){
     c.grantedUnits+=units;
     const recorded=row.grantTime?Date.parse(row.grantTime):NaN;
     const time=Number.isFinite(recorded)?recorded:row.id>1000000000000?row.id:NaN;
     const date=new Date(time);
     if(Number.isFinite(date.valueOf())){
      const month=campusMonth(date);
      c.months[month]=(c.months[month]||0)+units;
     }
    }
   }
  }
  // Batch IDs and individual voice receipts have their own durable keys.
  if(row.grantId||row.redeemCode||row.allocationId&&!row.allocationId.startsWith('batch:')||
    row.courseId!==undefined&&units<0&&row.reason?.startsWith('智能体对话：')&&row.id>1000000000000)controls.push(row);
  if(row.reason?.startsWith(testMarker))testIds.push(row.reason.slice(testMarker.length).split(' · ',1)[0]);
 }
 if(controls.length)result.controls=controls.concat(index.controls);
 if(testIds.length)result.avatarTestIds=testIds.concat(index.avatarTestIds);
 // The original reconciliation check compared ordered id/amount pairs. Chain
 // from the oldest end so appending an entry never re-reads previous rows.
 for(let i=prefix.length-1;i>=0;i--){
  const {id,amount}=prefix[i];
  result.fingerprint=extendFingerprint(result.fingerprint,id,amount);
 }
 // Imported timestamps need not be ordered. ES stable sort preserves the
 // old wallet's treatment of duplicate timestamps. Native writes use maxId+1.
 for(const row of prefix.length===1?prefix:prefix.slice().sort((a,b)=>a.id-b.id))
  applyWalletRow(result,row);
 return result;
}
export function applyWalletRow(index:LedgerIndex,row:Ledger){
 allocate(index.unitsByKind,Math.round(row.amount*10000),row.walletParts,row.walletKind);
}
export function buildLedgerIndex(rows:Ledger[]):LedgerIndex{
 return extendLedgerIndex({count:0,maxId:0,incomeUnits:0,expenseUnits:0,classes:{},courses:{},controls:[],
  avatarTestIds:[],fingerprint:'',unitsByKind:{'赠送':0,'订阅':0,'充值':0,'收益':0}},rows);
}

export function ledgerTotals(rows:Ledger[],classIds?:ReadonlySet<string>){
 const index=storedLedgerIndex(rows);
 if(!index){
  const totals={count:0,incomeUnits:0,expenseUnits:0},ids=new Set<number>();
  for(const row of rows){
   if(classIds&&(!row.classId||!classIds.has(row.classId)))continue;
   accumulate(totals,Math.round(row.amount*10000));
   const course=row.courseId??row.grantCourseId;
   if(course!==undefined)ids.add(course);
  }
  return {...totals,courseIds:[...ids]};
 }
 if(!classIds)return {count:index.count,incomeUnits:index.incomeUnits,expenseUnits:index.expenseUnits,courseIds:Object.keys(index.courses).map(Number)};
 const totals={count:0,incomeUnits:0,expenseUnits:0},ids=new Set<number>();
 for(const id of classIds){
  const c=index.classes[JSON.stringify([id])];
  if(!c)continue;
  totals.count+=c.count;totals.incomeUnits+=c.incomeUnits;totals.expenseUnits+=c.expenseUnits;
  for(const course of Object.keys(c.courses))ids.add(Number(course));
 }
 return {...totals,courseIds:[...ids]};
}

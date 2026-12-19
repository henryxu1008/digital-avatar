import type {Ledger} from './identity.ts';

// Replays the local ledger in integer ten-thousandths. Historical spending predating
// allocation may have used another course's grant, so replay preserves that history.
export function walletAllocation(ledger:Ledger[]){
 const balances:Record<'赠送'|'订阅'|'充值'|'收益',number>={'赠送':0,'订阅':0,'充值':0,'收益':0};
 const kinds=['赠送','订阅','充值','收益'] as const;
 const reserved=new Map<number,number>();
 const courseUsed=new Map<number,number>();
 const useReserved=(id:number,need:number)=>{const use=Math.min(need,reserved.get(id)||0);reserved.set(id,(reserved.get(id)||0)-use);courseUsed.set(id,(courseUsed.get(id)||0)+use);return use};
 for(const row of [...ledger].sort((a,b)=>a.id-b.id)){
  const units=Math.round(row.amount*10000),id=row.courseId;
  if(units>=0){
   if(row.grantId&&id!==undefined)reserved.set(id,(reserved.get(id)||0)+units);
   else if(row.walletParts&&Math.round(Object.values(row.walletParts).reduce((n,v)=>n+(v||0),0)*10000)===units){
    for(const kind of kinds)balances[kind]+=Math.round((row.walletParts[kind]||0)*10000);
   }else balances[row.walletKind||'赠送']+=units;
   continue;
  }
  let need=-units;
  if(id!==undefined)need-=useReserved(id,need);
  for(const kind of kinds){const common=Math.min(need,balances[kind]);balances[kind]-=common;need-=common}
  // Old ledgers allowed unrestricted spending. Reconcile those entries in stable order.
  if(need)for(const key of reserved.keys()){need-=useReserved(key,need);if(!need)break}
 }
 // Course grants are teaching gift points.
 const reservedTotal=[...reserved.values()].reduce((n,v)=>n+v,0);
 return {shared:kinds.reduce((n,k)=>n+balances[k],0)/10000,sharedBalances:Object.fromEntries(kinds.map(k=>[k,balances[k]/10000])) as Record<typeof kinds[number],number>,earnings:balances['收益']/10000,balances:{'赠送':(balances['赠送']+reservedTotal)/10000,'订阅':balances['订阅']/10000,'充值':balances['充值']/10000},courses:new Map([...reserved].map(([id,n])=>[id,n/10000])),courseUsed:new Map([...courseUsed].map(([id,n])=>[id,n/10000]))};
}
export function sharedDebitParts(ledger:Ledger[],amount:number){
 const a=walletAllocation(ledger).sharedBalances,parts:Partial<Record<keyof typeof a,number>>={};
 let need=Math.round(amount*10000);
 for(const kind of ['赠送','订阅','充值','收益'] as const){const use=Math.min(need,Math.round(a[kind]*10000));if(use)parts[kind]=use/10000;need-=use}
 return need===0?parts:undefined;
}
export function spendablePoints(ledger:Ledger[],courseId?:number){
 const a=walletAllocation(ledger);
 return Math.round((a.shared+(courseId===undefined?0:a.courses.get(courseId)||0))*10000)/10000;
}

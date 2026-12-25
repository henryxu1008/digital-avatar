import type {Ledger} from './identity.ts';

const kinds=['赠送','订阅','充值','收益'] as const;
type Kind=typeof kinds[number];

// All credits belong to the account. Course IDs on historical grants and
// charges remain reporting metadata, and never restrict spending.
export function walletAllocation(ledger:Ledger[]){
 const units:Record<Kind,number>={'赠送':0,'订阅':0,'充值':0,'收益':0};
 const courseUsed=new Map<number,number>();
 for(const row of [...ledger].sort((a,b)=>a.id-b.id)){
  const amount=Math.round(row.amount*10000);
  const parts=row.walletParts;
  const validParts=!!parts&&kinds.every(k=>Number.isFinite(parts[k]??0)&&(parts[k]??0)>=0)&&
   kinds.reduce((n,k)=>n+Math.round((parts[k]||0)*10000),0)===Math.abs(amount);
  if(amount>=0){
   if(validParts)for(const k of kinds)units[k]+=Math.round((parts![k]||0)*10000);
   else units[row.walletKind||'赠送']+=amount;
   continue;
  }
  if(row.courseId!==undefined)courseUsed.set(row.courseId,(courseUsed.get(row.courseId)||0)-amount);
  let remaining=-amount;
  if(validParts&&kinds.every(k=>units[k]>=Math.round((parts![k]||0)*10000))){
   for(const k of kinds){const use=Math.round((parts![k]||0)*10000);units[k]-=use;remaining-=use}
  }
  for(const k of kinds){
   const use=Math.min(remaining,Math.max(0,units[k]));units[k]-=use;remaining-=use;
  }
  // Preserve the ledger total even when an old entry has incomplete attribution.
  if(remaining)units['赠送']-=remaining;
 }
 const balancesByKind=Object.fromEntries(kinds.map(k=>[k,units[k]/10000])) as Record<Kind,number>;
 return {
  total:kinds.reduce((n,k)=>n+units[k],0)/10000,balancesByKind,
  earnings:units['收益']/10000,
  balances:{'赠送':units['赠送']/10000,'订阅':units['订阅']/10000,'充值':units['充值']/10000},
  courses:new Map<number,number>(),
  courseUsed:new Map([...courseUsed].map(([id,n])=>[id,n/10000]))
 };
}

export function debitParts(ledger:Ledger[],amount:number){
 if(!Number.isFinite(amount)||amount<0)return undefined;
 const a=walletAllocation(ledger).balancesByKind,parts:Partial<Record<Kind,number>>={};
 let need=Math.round(amount*10000);
 for(const kind of kinds){
  const use=Math.min(need,Math.max(0,Math.round(a[kind]*10000)));
  if(use)parts[kind]=use/10000;need-=use;
 }
 return need===0?parts:undefined;
}

// Kept as an optional argument for callers with course context.
export function spendablePoints(ledger:Ledger[],_courseId?:number){
 return walletAllocation(ledger).total;
}

import type {Ledger} from './identity.ts';

import {balanceKinds as kinds,ledgerIndex} from './ledger-index.ts';
type Kind=typeof kinds[number];

// All credits belong to the account. Course IDs on historical grants and
// charges remain reporting metadata, and never restrict spending.
export function walletAllocation(ledger:Ledger[]){
 const {unitsByKind:units,courses}=ledgerIndex(ledger);
 const courseUsed=new Map<number,number>();
 for(const [id,c] of Object.entries(courses))if(c.usedUnits)courseUsed.set(Number(id),c.usedUnits);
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
 const a=ledgerIndex(ledger).unitsByKind,parts:Partial<Record<Kind,number>>={};
 let need=Math.round(amount*10000);
 for(const kind of kinds){
  const use=Math.min(need,Math.max(0,a[kind]));
  if(use)parts[kind]=use/10000;need-=use;
 }
 return need===0?parts:undefined;
}

// Kept as an optional argument for callers with course context.
export function spendablePoints(ledger:Ledger[],_courseId?:number){
 const index=ledgerIndex(ledger);
 return (index.incomeUnits-index.expenseUnits)/10000;
}

import {promisifyRequest} from 'idb-keyval';
import type {Store,User} from './identity.ts';
import type {AutomationAward} from './credit-automation-engine.ts';
import {applyAutomationAwards} from './credit-automation-store.ts';
import {withPoints,getAccount} from './points-query.ts';
import {activityChange,activityKey,activityRow} from './activity-records.ts';
import {readWallets,walletChanges} from './points-accounts.ts';
import {commerceChanges} from './commerce-index.ts';
import {dirKey} from './directory-index.ts';
import {patchFor,type Cell,StoreConflict} from './learning-database.ts';
import {commitActivity,currentProject} from './local-persistence.ts';

const page='额度与兑换码';
// The old service returns one receipt list. Match only its IDs, without
// reconstructing historical awards, personal profiles or the school roster.
export function checkRemoteAwards(store:Store,awards:AutomationAward[],signal?:AbortSignal){
 return withPoints(store,page,async ctx=>{
  const known=new Map<string,number>(),eligible=new Set<string>();
  const visitors=new Map(store.visitorAccounts?.map(v=>[v.id,v]));
  for(let i=0;i<awards.length;i+=64){
   ctx.check();
   await Promise.all(awards.slice(i,i+64).map(async a=>{
    const key=activityKey('creditAutomationAwards',a.id);
    const receipt=await promisifyRequest<Cell|undefined>(ctx.table.get([ctx.space,key]));
    if(receipt){
     known.set(a.id,activityRow<'creditAutomationAwards'>(receipt).row.amount);
     return;
    }
    const visitor=a.role==='访客端'?visitors.get(a.accountId):undefined;
    const user=a.role==='访客端'?undefined:await getAccount(ctx,a.accountId);
    const amount=visitor?.points??user?.balance??NaN;
    if(!(visitor&&visitor.status!=='停用')&&!(user?.enabled&&user.role===a.role))return;
    if(Number.isFinite(amount)&&amount>=0&&amount+a.amount<=Number.MAX_SAFE_INTEGER/10000)eligible.add(a.id);
   }));
  }
  return {known,eligible};
 },signal);
}

export async function syncRemoteAwards(store:Store,user:User,awards:AutomationAward[]){
 let current=store;
 for(let i=0;i<awards.length;i+=256){
  const chunk=awards.slice(i,i+256);
  const patch=await withPoints(current,page,async ctx=>{
   const ids=chunk.filter(a=>a.role!=='访客端').map(a=>a.accountId);
   const {view,cells}=await readWallets(ctx.table,ctx.space,current,ids);
   const visitors=[...new Set(chunk.filter(a=>a.role==='访客端').map(a=>a.accountId))];
   await Promise.all(visitors.map(async id=>{
    const key='commerce-visitor:'+JSON.stringify([id]);
    const row=await promisifyRequest<Cell>(ctx.table.get([ctx.space,key]));
    if(!row)throw new StoreConflict();
    cells.set(key,row);
   }));
   const next=applyAutomationAwards(view,user,chunk);
   const stamp=-Date.now()*1000,audit=next.audits[0];
   const changes=[...walletChanges(view,next,cells),...commerceChanges(view,next,cells),
    ...chunk.map((a,j)=>activityChange('creditAutomationAwards',a,stamp+j)),
    {key:dirKey('audits',audit.id),value:{rank:stamp,row:audit}}];
   return {...patchFor(changes,cells),sequence:ctx.sequence};
  });
  await commitActivity(current,patch);
  current=currentProject();
 }
 return current;
}

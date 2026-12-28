import type {Store} from './identity.ts';
import {currentProject,flushLearningWrites,isCurrentStore,prepareLocalAutomation} from './local-persistence.ts';
import {withCreditAutomationLock} from './credit-automation-lock.ts';
import {remoteAccountCredits,grantAccountCredits,creditsChanged,remoteAccountId} from './account-credits-client.ts';

// Both the timer and the operator use the same durable, bounded turns.
// Stop between transactions on logout or if a new rule takes effect.
export async function runScheduledAwards(store:Store,publish:(s:Store)=>void,blocked:()=>boolean){
 let current=store,applied=false;
 const version=store.creditAutomationRule?.version,actorId=store.creditAutomationActorId;
 if(!actorId)return false;
 while(!blocked()&&current.creditAutomationRule?.enabled&&current.creditAutomationRule.version===version&&current.creditAutomationActorId===actorId){
  const plan=await prepareLocalAutomation(current);
  if(!plan||blocked())return applied;
  const {next}=plan;
  if(remoteAccountCredits){
   const existing=new Set(current.creditAutomationAwards?.map(a=>a.id));
   for(const award of next.creditAutomationAwards??[]){
    if(existing.has(award.id))continue;
    if(blocked()||!isCurrentStore(current))return applied;
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(award.id));
    const id='auto:'+Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
    await grantAccountCredits(actorId,id,[remoteAccountId(award.accountId,award.role)],award.amount,'自动积分');
   }
  }
  let committed=false;
  await withCreditAutomationLock(()=>{
   if(blocked()||!isCurrentStore(current))return;
   plan.commit();committed=true;publish(next);
   if(remoteAccountCredits)creditsChanged();
  });
  if(!committed)return applied;
  applied=true;
  await flushLearningWrites();
  if(!plan.more)break;
  current=currentProject();
 }
 return applied;
}
